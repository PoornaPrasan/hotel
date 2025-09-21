import express from 'express';
import { db } from '../database/init';
import { AuthRequest, requireRole } from '../middleware/auth';

const router = express.Router();

// Get daily report
router.get('/daily/:date', requireRole(['admin', 'manager']), (req: AuthRequest, res) => {
  const { date } = req.params;

  // Check if report already exists
  db.get('SELECT * FROM daily_reports WHERE report_date = ?', [date], (err, existingReport) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (existingReport) {
      return res.json({ report: existingReport });
    }

    // Generate report for the date
    generateDailyReport(date, (err, report) => {
      if (err) {
        return res.status(500).json({ error: 'Failed to generate report' });
      }
      res.json({ report });
    });
  });
});

// Get occupancy report for date range
router.get('/occupancy', requireRole(['admin', 'manager']), (req: AuthRequest, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'Start date and end date are required' });
  }

  db.all(
    'SELECT * FROM daily_reports WHERE report_date BETWEEN ? AND ? ORDER BY report_date',
    [startDate, endDate],
    (err, reports) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      res.json({ reports });
    }
  );
});

// Get revenue report
router.get('/revenue', requireRole(['admin', 'manager']), (req: AuthRequest, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'Start date and end date are required' });
  }

  db.all(
    `SELECT 
      report_date,
      room_revenue,
      additional_revenue,
      total_revenue
     FROM daily_reports 
     WHERE report_date BETWEEN ? AND ? 
     ORDER BY report_date`,
    [startDate, endDate],
    (err, reports) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      // Calculate totals
      const totals = reports.reduce((acc, report) => ({
        roomRevenue: acc.roomRevenue + report.room_revenue,
        additionalRevenue: acc.additionalRevenue + report.additional_revenue,
        totalRevenue: acc.totalRevenue + report.total_revenue
      }), { roomRevenue: 0, additionalRevenue: 0, totalRevenue: 0 });

      res.json({ reports, totals });
    }
  );
});

// Get reservation statistics
router.get('/reservations', requireRole(['admin', 'manager']), (req: AuthRequest, res) => {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'Start date and end date are required' });
  }

  db.all(
    `SELECT 
      DATE(created_at) as date,
      COUNT(*) as total_reservations,
      SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
      SUM(CASE WHEN status = 'checked-in' THEN 1 ELSE 0 END) as checked_in,
      SUM(CASE WHEN status = 'checked-out' THEN 1 ELSE 0 END) as checked_out,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
      SUM(CASE WHEN status = 'no-show' THEN 1 ELSE 0 END) as no_shows,
      SUM(CASE WHEN is_company_booking = 1 THEN 1 ELSE 0 END) as company_bookings,
      AVG(total_amount) as avg_booking_value
     FROM reservations 
     WHERE DATE(created_at) BETWEEN ? AND ?
     GROUP BY DATE(created_at)
     ORDER BY date`,
    [startDate, endDate],
    (err, stats) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      res.json({ stats });
    }
  );
});

// Get current occupancy status
router.get('/occupancy/current', requireRole(['admin', 'manager', 'clerk']), (req: AuthRequest, res) => {
  const today = new Date().toISOString().split('T')[0];

  // Get total rooms
  db.get('SELECT COUNT(*) as total FROM rooms', (err, totalRooms: any) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    // Get occupied rooms
    db.get(
      `SELECT COUNT(*) as occupied FROM reservations 
       WHERE status = 'checked-in' 
       AND check_in_date <= ? 
       AND check_out_date > ?`,
      [today, today],
      (err, occupiedRooms: any) => {
        if (err) {
          return res.status(500).json({ error: 'Database error' });
        }

        // Get rooms by status
        db.all(
          'SELECT status, COUNT(*) as count FROM rooms GROUP BY status',
          (err, roomsByStatus) => {
            if (err) {
              return res.status(500).json({ error: 'Database error' });
            }

            const occupancyRate = totalRooms.total > 0 
              ? (occupiedRooms.occupied / totalRooms.total * 100).toFixed(2)
              : 0;

            res.json({
              totalRooms: totalRooms.total,
              occupiedRooms: occupiedRooms.occupied,
              occupancyRate: parseFloat(occupancyRate),
              roomsByStatus
            });
          }
        );
      }
    );
  });
});

// Generate daily report function
function generateDailyReport(date: string, callback: (err: any, report?: any) => void) {
  // Get total rooms
  db.get('SELECT COUNT(*) as total FROM rooms', (err, totalRooms: any) => {
    if (err) return callback(err);

    // Get occupied rooms for the date
    db.get(
      `SELECT COUNT(*) as occupied FROM reservations 
       WHERE status IN ('checked-in', 'confirmed') 
       AND check_in_date <= ? 
       AND check_out_date > ?`,
      [date, date],
      (err, occupiedRooms: any) => {
        if (err) return callback(err);

        // Get revenue for the date
        db.get(
          `SELECT 
            COALESCE(SUM(CASE WHEN r.check_in_date = ? THEN r.total_amount ELSE 0 END), 0) as room_revenue,
            COALESCE(SUM(bi.amount), 0) as additional_revenue
           FROM reservations r
           LEFT JOIN billing b ON r.id = b.reservation_id
           LEFT JOIN billing_items bi ON b.id = bi.billing_id AND bi.date = ?
           WHERE r.check_in_date <= ? AND r.check_out_date > ?`,
          [date, date, date, date],
          (err, revenue: any) => {
            if (err) return callback(err);

            // Get reservation statistics for the date
            db.get(
              `SELECT 
                COUNT(*) as total_reservations,
                SUM(CASE WHEN status = 'confirmed' AND DATE(created_at) = ? THEN 1 ELSE 0 END) as new_reservations,
                SUM(CASE WHEN status = 'checked-in' AND DATE(updated_at) = ? THEN 1 ELSE 0 END) as checked_in,
                SUM(CASE WHEN status = 'checked-out' AND DATE(updated_at) = ? THEN 1 ELSE 0 END) as checked_out,
                SUM(CASE WHEN status = 'cancelled' AND DATE(updated_at) = ? THEN 1 ELSE 0 END) as cancelled,
                SUM(CASE WHEN status = 'no-show' AND DATE(updated_at) = ? THEN 1 ELSE 0 END) as no_shows
               FROM reservations 
               WHERE check_in_date <= ? AND check_out_date > ?`,
              [date, date, date, date, date, date, date],
              (err, reservationStats: any) => {
                if (err) return callback(err);

                const occupancyPercentage = totalRooms.total > 0 
                  ? (occupiedRooms.occupied / totalRooms.total * 100)
                  : 0;

                const totalRevenue = revenue.room_revenue + revenue.additional_revenue;

                const reportData = {
                  report_date: date,
                  total_rooms: totalRooms.total,
                  occupied_rooms: occupiedRooms.occupied,
                  occupancy_percentage: occupancyPercentage,
                  room_revenue: revenue.room_revenue,
                  additional_revenue: revenue.additional_revenue,
                  total_revenue: totalRevenue,
                  new_reservations: reservationStats.new_reservations || 0,
                  checked_in: reservationStats.checked_in || 0,
                  checked_out: reservationStats.checked_out || 0,
                  cancelled: reservationStats.cancelled || 0,
                  no_shows: reservationStats.no_shows || 0
                };

                // Save report to database
                db.run(
                  `INSERT OR REPLACE INTO daily_reports (
                    report_date, total_rooms, occupied_rooms, occupancy_percentage,
                    room_revenue, additional_revenue, total_revenue,
                    new_reservations, checked_in, checked_out, cancelled, no_shows
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    reportData.report_date,
                    reportData.total_rooms,
                    reportData.occupied_rooms,
                    reportData.occupancy_percentage,
                    reportData.room_revenue,
                    reportData.additional_revenue,
                    reportData.total_revenue,
                    reportData.new_reservations,
                    reportData.checked_in,
                    reportData.checked_out,
                    reportData.cancelled,
                    reportData.no_shows
                  ],
                  function(err) {
                    if (err) return callback(err);
                    callback(null, reportData);
                  }
                );
              }
            );
          }
        );
      }
    );
  });
}

export default router;