import express from 'express';
import { db } from '../database/init';
import { AuthRequest, requireRole } from '../middleware/auth';

const router = express.Router();

// Get all rooms
router.get('/', (req: AuthRequest, res) => {
  db.all('SELECT * FROM rooms ORDER BY number', (err, rooms) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    // Parse amenities JSON for each room
    const parsedRooms = rooms.map((room: any) => ({
      ...room,
      amenities: room.amenities ? JSON.parse(room.amenities) : []
    }));

    res.json({ rooms: parsedRooms });
  });
});

// Get available rooms for date range
router.get('/available', (req: AuthRequest, res) => {
  const { checkIn, checkOut, roomType } = req.query;

  if (!checkIn || !checkOut) {
    return res.status(400).json({ error: 'Check-in and check-out dates are required' });
  }

  let query = `
    SELECT r.* FROM rooms r
    WHERE r.status != 'maintenance'
    AND r.id NOT IN (
      SELECT DISTINCT room_id FROM reservations
      WHERE status IN ('confirmed', 'checked-in')
      AND (
        (check_in_date <= ? AND check_out_date > ?) OR
        (check_in_date < ? AND check_out_date >= ?) OR
        (check_in_date >= ? AND check_out_date <= ?)
      )
    )
  `;

  const params = [checkIn, checkIn, checkOut, checkOut, checkIn, checkOut];

  if (roomType) {
    query += ' AND r.type = ?';
    params.push(roomType as string);
  }

  query += ' ORDER BY r.number';

  db.all(query, params, (err, rooms) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    const parsedRooms = rooms.map((room: any) => ({
      ...room,
      amenities: room.amenities ? JSON.parse(room.amenities) : []
    }));

    res.json({ rooms: parsedRooms });
  });
});

// Get room by ID
router.get('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;

  db.get('SELECT * FROM rooms WHERE id = ?', [id], (err, room: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    room.amenities = room.amenities ? JSON.parse(room.amenities) : [];
    res.json({ room });
  });
});

// Create new room (admin/clerk only)
router.post('/', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { number, type, capacity, price, amenities, floor } = req.body;

  if (!number || !type || !capacity || !price || !floor) {
    return res.status(400).json({ error: 'All required fields must be provided' });
  }

  const amenitiesJson = JSON.stringify(amenities || []);

  db.run(
    'INSERT INTO rooms (number, type, capacity, price, amenities, floor) VALUES (?, ?, ?, ?, ?, ?)',
    [number, type, capacity, price, amenitiesJson, floor],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint failed')) {
          return res.status(400).json({ error: 'Room number already exists' });
        }
        return res.status(500).json({ error: 'Failed to create room' });
      }

      res.status(201).json({
        message: 'Room created successfully',
        roomId: this.lastID
      });
    }
  );
});

// Update room (admin/clerk only)
router.put('/:id', requireRole(['admin', 'clerk']), (req: AuthRequest, res) => {
  const { id } = req.params;
  const { number, type, capacity, price, amenities, status, floor } = req.body;

  const amenitiesJson = amenities ? JSON.stringify(amenities) : null;

  db.run(
    `UPDATE rooms SET 
     number = COALESCE(?, number),
     type = COALESCE(?, type),
     capacity = COALESCE(?, capacity),
     price = COALESCE(?, price),
     amenities = COALESCE(?, amenities),
     status = COALESCE(?, status),
     floor = COALESCE(?, floor),
     updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [number, type, capacity, price, amenitiesJson, status, floor, id],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to update room' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'Room not found' });
      }

      res.json({ message: 'Room updated successfully' });
    }
  );
});

// Delete room (admin only)
router.delete('/:id', requireRole(['admin']), (req: AuthRequest, res) => {
  const { id } = req.params;

  // Check if room has active reservations
  db.get(
    'SELECT COUNT(*) as count FROM reservations WHERE room_id = ? AND status IN ("confirmed", "checked-in")',
    [id],
    (err, result: any) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      if (result.count > 0) {
        return res.status(400).json({ error: 'Cannot delete room with active reservations' });
      }

      db.run('DELETE FROM rooms WHERE id = ?', [id], function(err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to delete room' });
        }

        if (this.changes === 0) {
          return res.status(404).json({ error: 'Room not found' });
        }

        res.json({ message: 'Room deleted successfully' });
      });
    }
  );
});

export default router;