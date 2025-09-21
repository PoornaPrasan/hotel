import express from 'express';
import { db } from '../database/init';
import { AuthRequest, requireRole } from '../middleware/auth';

const router = express.Router();

// Get all reservations (with role-based filtering)
router.get('/', (req: AuthRequest, res) => {
  const currentUser = req.user;
  let query = 'SELECT * FROM reservations';
  let params: any[] = [];

  // Filter based on user role
  if (currentUser?.role === 'customer') {
    query += ' WHERE customer_id = ?';
    params.push(currentUser.id);
  } else if (currentUser?.role === 'travel_company') {
    query += ' WHERE is_company_booking = 1';
  }

  query += ' ORDER BY created_at DESC';

  db.all(query, params, (err, reservations) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    res.json({ reservations });
  });
});

// Get reservation by ID
router.get('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const currentUser = req.user;

  db.get('SELECT * FROM reservations WHERE id = ?', [id], (err, reservation: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Check access permissions
    if (currentUser?.role === 'customer' && reservation.customer_id !== currentUser.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (currentUser?.role === 'travel_company' && !reservation.is_company_booking) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json({ reservation });
  });
});

// Create new reservation
router.post('/', (req: AuthRequest, res) => {
  const {
    customerName,
    customerEmail,
    customerPhone,
    roomId,
    checkInDate,
    checkOutDate,
    guests,
    paymentMethod,
    cardLast4,
    cardExpMonth,
    cardExpYear,
    specialRequests,
    isCompanyBooking,
    discount
  } = req.body;

  const currentUser = req.user;

  // Validate required fields
  if (!customerName || !customerEmail || !customerPhone || !roomId || !checkInDate || !checkOutDate || !guests) {
    return res.status(400).json({ error: 'All required fields must be provided' });
  }

  // Get room details
  db.get('SELECT * FROM rooms WHERE id = ?', [roomId], (err, room: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!room) {
      return res.status(400).json({ error: 'Room not found' });
    }

    // Check room availability
    db.get(
      `SELECT COUNT(*) as count FROM reservations 
       WHERE room_id = ? AND status IN ('confirmed', 'checked-in')
       AND (
         (check_in_date <= ? AND check_out_date > ?) OR
         (check_in_date < ? AND check_out_date >= ?) OR
         (check_in_date >= ? AND check_out_date <= ?)
       )`,
      [roomId, checkInDate, checkInDate, checkOutDate, checkOutDate, checkInDate, checkOutDate],
      (err, result: any) => {
        if (err) {
          return res.status(500).json({ error: 'Database error' });
        }

        if (result.count > 0) {
          return res.status(400).json({ error: 'Room is not available for selected dates' });
        }

        // Calculate total amount
        const checkIn = new Date(checkInDate);
        const checkOut = new Date(checkOutDate);
        const nights = Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 3600 * 24));
        let totalAmount = room.price * nights;

        // Apply discount for company bookings
        if (isCompanyBooking && discount) {
          totalAmount *= (1 - discount / 100);
        }

        const depositAmount = paymentMethod === 'credit_card' ? totalAmount * 0.5 : 0;

        // Create reservation
        db.run(
          `INSERT INTO reservations (
            customer_id, customer_name, customer_email, customer_phone,
            room_id, room_number, check_in_date, check_out_date, guests,
            total_amount, deposit_amount, payment_method,
            card_last4, card_exp_month, card_exp_year,
            special_requests, is_company_booking, company_id, discount
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            currentUser?.id || null,
            customerName,
            customerEmail,
            customerPhone,
            roomId,
            room.number,
            checkInDate,
            checkOutDate,
            guests,
            totalAmount,
            depositAmount,
            paymentMethod,
            cardLast4,
            cardExpMonth,
            cardExpYear,
            specialRequests,
            isCompanyBooking ? 1 : 0,
            isCompanyBooking ? currentUser?.id : null,
            discount || 0
          ],
          function(err) {
            if (err) {
              return res.status(500).json({ error: 'Failed to create reservation' });
            }

            // Update room status if reservation is confirmed
            if (paymentMethod !== 'pending') {
              db.run('UPDATE rooms SET status = "reserved" WHERE id = ?', [roomId]);
            }

            res.status(201).json({
              message: 'Reservation created successfully',
              reservationId: this.lastID,
              totalAmount,
              depositAmount
            });
          }
        );
      }
    );
  });
});

// Update reservation
router.put('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const { status, specialRequests } = req.body;
  const currentUser = req.user;

  // Get current reservation
  db.get('SELECT * FROM reservations WHERE id = ?', [id], (err, reservation: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Check permissions
    const canModify = 
      ['admin', 'clerk'].includes(currentUser?.role || '') ||
      (currentUser?.role === 'customer' && reservation.customer_id === currentUser.id) ||
      (currentUser?.role === 'travel_company' && reservation.is_company_booking);

    if (!canModify) {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.run(
      `UPDATE reservations SET 
       status = COALESCE(?, status),
       special_requests = COALESCE(?, special_requests),
       updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, specialRequests, id],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to update reservation' });
        }

        // Update room status based on reservation status
        if (status) {
          let roomStatus = 'available';
          if (status === 'confirmed') roomStatus = 'reserved';
          else if (status === 'checked-in') roomStatus = 'occupied';
          else if (['checked-out', 'cancelled', 'no-show'].includes(status)) roomStatus = 'available';

          db.run('UPDATE rooms SET status = ? WHERE id = ?', [roomStatus, reservation.room_id]);
        }

        res.json({ message: 'Reservation updated successfully' });
      }
    );
  });
});

// Cancel reservation
router.delete('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const currentUser = req.user;

  db.get('SELECT * FROM reservations WHERE id = ?', [id], (err, reservation: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    // Check permissions
    const canCancel = 
      ['admin', 'clerk'].includes(currentUser?.role || '') ||
      (currentUser?.role === 'customer' && reservation.customer_id === currentUser.id) ||
      (currentUser?.role === 'travel_company' && reservation.is_company_booking);

    if (!canCancel) {
      return res.status(403).json({ error: 'Access denied' });
    }

    db.run(
      'UPDATE reservations SET status = "cancelled", updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [id],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to cancel reservation' });
        }

        // Update room status to available
        db.run('UPDATE rooms SET status = "available" WHERE id = ?', [reservation.room_id]);

        res.json({ message: 'Reservation cancelled successfully' });
      }
    );
  });
});

// Check-in
router.post('/:id/checkin', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { id } = req.params;

  db.get('SELECT * FROM reservations WHERE id = ?', [id], (err, reservation: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    if (reservation.status !== 'confirmed') {
      return res.status(400).json({ error: 'Only confirmed reservations can be checked in' });
    }

    db.run(
      'UPDATE reservations SET status = "checked-in", updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [id],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to check in' });
        }

        // Update room status
        db.run('UPDATE rooms SET status = "occupied" WHERE id = ?', [reservation.room_id]);

        res.json({ message: 'Check-in successful' });
      }
    );
  });
});

// Check-out
router.post('/:id/checkout', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { id } = req.params;

  db.get('SELECT * FROM reservations WHERE id = ?', [id], (err, reservation: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!reservation) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    if (reservation.status !== 'checked-in') {
      return res.status(400).json({ error: 'Only checked-in reservations can be checked out' });
    }

    db.run(
      'UPDATE reservations SET status = "checked-out", updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [id],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to check out' });
        }

        // Update room status
        db.run('UPDATE rooms SET status = "available" WHERE id = ?', [reservation.room_id]);

        res.json({ message: 'Check-out successful' });
      }
    );
  });
});

export default router;