import express from 'express';
import { db } from '../database/init';
import { AuthRequest, requireRole } from '../middleware/auth';

const router = express.Router();

// Get all users (admin only)
router.get('/', requireRole(['admin']), (req: AuthRequest, res) => {
  db.all('SELECT id, email, name, phone, role, created_at FROM users ORDER BY created_at DESC', (err, users) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }
    res.json({ users });
  });
});

// Get user by ID
router.get('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const currentUser = req.user;

  // Users can only view their own profile unless they're admin/manager
  if (currentUser?.id !== parseInt(id) && !['admin', 'manager'].includes(currentUser?.role || '')) {
    return res.status(403).json({ error: 'Access denied' });
  }

  db.get('SELECT id, email, name, phone, role, created_at FROM users WHERE id = ?', [id], (err, user) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  });
});

// Update user profile
router.put('/:id', (req: AuthRequest, res) => {
  const { id } = req.params;
  const { name, phone } = req.body;
  const currentUser = req.user;

  // Users can only update their own profile unless they're admin
  if (currentUser?.id !== parseInt(id) && currentUser?.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied' });
  }

  db.run(
    'UPDATE users SET name = ?, phone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [name, phone, id],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to update user' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'User not found' });
      }

      res.json({ message: 'User updated successfully' });
    }
  );
});

// Delete user (admin only)
router.delete('/:id', requireRole(['admin']), (req: AuthRequest, res) => {
  const { id } = req.params;

  db.run('DELETE FROM users WHERE id = ?', [id], function(err) {
    if (err) {
      return res.status(500).json({ error: 'Failed to delete user' });
    }

    if (this.changes === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ message: 'User deleted successfully' });
  });
});

export default router;