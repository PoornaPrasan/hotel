import express from 'express';
import { db } from '../database/init';
import { AuthRequest, requireRole } from '../middleware/auth';

const router = express.Router();

// Get all billing records (with role-based filtering)
router.get('/', (req: AuthRequest, res) => {
  const currentUser = req.user;
  let query = 'SELECT * FROM billing';
  let params: any[] = [];

  // Filter based on user role
  if (currentUser?.role === 'customer') {
    query += ' WHERE customer_id = ?';
    params.push(currentUser.id);
  }

  query += ' ORDER BY created_at DESC';

  db.all(query, params, (err, billings) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    res.json({ billings });
  });
});

// Get billing record by ID
router.get('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const currentUser = req.user;

  db.get('SELECT * FROM billing WHERE id = ?', [id], (err, billing: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!billing) {
      return res.status(404).json({ error: 'Billing record not found' });
    }

    // Check access permissions
    if (currentUser?.role === 'customer' && billing.customer_id !== currentUser.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Get billing items
    db.all('SELECT * FROM billing_items WHERE billing_id = ?', [id], (err, items) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      res.json({ 
        billing: {
          ...billing,
          items: items || []
        }
      });
    });
  });
});

// Create billing record (admin/clerk only)
router.post('/', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const {
    reservationId,
    customerId,
    roomCharges,
    additionalCharges,
    paymentMethod
  } = req.body;

  if (!reservationId || !customerId || !roomCharges) {
    return res.status(400).json({ error: 'Required fields missing' });
  }

  const totalAmount = roomCharges + (additionalCharges || 0);

  db.run(
    `INSERT INTO billing (
      reservation_id, customer_id, room_charges, 
      additional_charges, total_amount, payment_method
    ) VALUES (?, ?, ?, ?, ?, ?)`,
    [reservationId, customerId, roomCharges, additionalCharges || 0, totalAmount, paymentMethod],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to create billing record' });
      }

      res.status(201).json({
        message: 'Billing record created successfully',
        billingId: this.lastID
      });
    }
  );
});

// Add billing item (admin/clerk only)
router.post('/:id/items', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { id } = req.params;
  const { description, amount, category, date } = req.body;

  if (!description || !amount || !category) {
    return res.status(400).json({ error: 'Required fields missing' });
  }

  // Check if billing record exists
  db.get('SELECT * FROM billing WHERE id = ?', [id], (err, billing: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!billing) {
      return res.status(404).json({ error: 'Billing record not found' });
    }

    // Add billing item
    db.run(
      'INSERT INTO billing_items (billing_id, description, amount, category, date) VALUES (?, ?, ?, ?, ?)',
      [id, description, amount, category, date || new Date().toISOString().split('T')[0]],
      function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to add billing item' });
        }

        // Update billing total
        const newAdditionalCharges = billing.additional_charges + amount;
        const newTotalAmount = billing.room_charges + newAdditionalCharges;

        db.run(
          'UPDATE billing SET additional_charges = ?, total_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [newAdditionalCharges, newTotalAmount, id],
          (err) => {
            if (err) {
              return res.status(500).json({ error: 'Failed to update billing total' });
            }

            res.status(201).json({
              message: 'Billing item added successfully',
              itemId: this.lastID
            });
          }
        );
      }
    );
  });
});

// Update payment status (admin/clerk only)
router.put('/:id/payment', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { id } = req.params;
  const { paidAmount, paymentStatus, paymentMethod } = req.body;

  db.run(
    `UPDATE billing SET 
     paid_amount = COALESCE(?, paid_amount),
     payment_status = COALESCE(?, payment_status),
     payment_method = COALESCE(?, payment_method),
     updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [paidAmount, paymentStatus, paymentMethod, id],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to update payment' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'Billing record not found' });
      }

      res.json({ message: 'Payment updated successfully' });
    }
  );
});

// Get billing summary for customer
router.get('/customer/:customerId/summary', (req: AuthRequest, res) => {
  const { customerId } = req.params;
  const currentUser = req.user;

  // Check permissions
  if (currentUser?.role === 'customer' && currentUser.id !== parseInt(customerId)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  db.all(
    `SELECT 
      b.*,
      r.customer_name,
      r.room_number,
      r.check_in_date,
      r.check_out_date
     FROM billing b
     JOIN reservations r ON b.reservation_id = r.id
     WHERE b.customer_id = ?
     ORDER BY b.created_at DESC`,
    [customerId],
    (err, billings) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      res.json({ billings });
    }
  );
});

export default router;