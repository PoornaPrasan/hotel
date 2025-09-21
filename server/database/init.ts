import sqlite3 from 'sqlite3';
import path from 'path';
import bcrypt from 'bcryptjs';

const dbPath = path.join(__dirname, '../database.sqlite');
const db = new sqlite3.Database(dbPath);

export const initializeDatabase = () => {
  console.log('🗄️  Initializing SQLite database...');

  // Enable foreign keys
  db.run('PRAGMA foreign_keys = ON');

  // Create Users table
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'clerk', 'customer', 'travel_company')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create Rooms table
  db.run(`
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('standard', 'deluxe', 'suite', 'residential')),
      capacity INTEGER NOT NULL,
      price DECIMAL(10,2) NOT NULL,
      amenities TEXT, -- JSON string
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'maintenance', 'reserved')),
      floor INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create Reservations table
  db.run(`
    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      room_id INTEGER NOT NULL,
      room_number TEXT NOT NULL,
      check_in_date DATE NOT NULL,
      check_out_date DATE NOT NULL,
      guests INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'checked-in', 'checked-out', 'cancelled', 'no-show')),
      total_amount DECIMAL(10,2) NOT NULL,
      deposit_amount DECIMAL(10,2) DEFAULT 0,
      payment_method TEXT CHECK (payment_method IN ('credit_card', 'cash', 'pending')),
      card_last4 TEXT,
      card_exp_month INTEGER,
      card_exp_year INTEGER,
      special_requests TEXT,
      is_company_booking BOOLEAN DEFAULT FALSE,
      company_id INTEGER,
      discount DECIMAL(5,2) DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES users(id),
      FOREIGN KEY (room_id) REFERENCES rooms(id)
    )
  `);

  // Create Billing table
  db.run(`
    CREATE TABLE IF NOT EXISTS billing (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservation_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      room_charges DECIMAL(10,2) NOT NULL,
      additional_charges DECIMAL(10,2) DEFAULT 0,
      total_amount DECIMAL(10,2) NOT NULL,
      paid_amount DECIMAL(10,2) DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'partial', 'paid', 'refunded')),
      payment_method TEXT CHECK (payment_method IN ('credit_card', 'cash')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (reservation_id) REFERENCES reservations(id),
      FOREIGN KEY (customer_id) REFERENCES users(id)
    )
  `);

  // Create Billing Items table for additional charges
  db.run(`
    CREATE TABLE IF NOT EXISTS billing_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      billing_id INTEGER NOT NULL,
      description TEXT NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('room_service', 'restaurant', 'laundry', 'minibar', 'other')),
      date DATE NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (billing_id) REFERENCES billing(id)
    )
  `);

  // Create Reports table for daily summaries
  db.run(`
    CREATE TABLE IF NOT EXISTS daily_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_date DATE UNIQUE NOT NULL,
      total_rooms INTEGER NOT NULL,
      occupied_rooms INTEGER NOT NULL,
      occupancy_percentage DECIMAL(5,2) NOT NULL,
      room_revenue DECIMAL(10,2) NOT NULL,
      additional_revenue DECIMAL(10,2) NOT NULL,
      total_revenue DECIMAL(10,2) NOT NULL,
      new_reservations INTEGER DEFAULT 0,
      checked_in INTEGER DEFAULT 0,
      checked_out INTEGER DEFAULT 0,
      cancelled INTEGER DEFAULT 0,
      no_shows INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Insert default admin user and sample data
  insertDefaultData();

  console.log('✅ Database initialized successfully');
};

const insertDefaultData = () => {
  // Insert default users
  const defaultUsers = [
    {
      email: 'admin@granbell.com',
      password: 'admin123',
      name: 'System Administrator',
      role: 'admin',
      phone: '+1-555-0001'
    },
    {
      email: 'manager@granbell.com',
      password: 'manager123',
      name: 'Hotel Manager',
      role: 'manager',
      phone: '+1-555-0002'
    },
    {
      email: 'clerk@granbell.com',
      password: 'clerk123',
      name: 'Front Desk Clerk',
      role: 'clerk',
      phone: '+1-555-0003'
    },
    {
      email: 'customer@example.com',
      password: 'customer123',
      name: 'John Customer',
      role: 'customer',
      phone: '+1-555-0004'
    },
    {
      email: 'travel@company.com',
      password: 'travel123',
      name: 'Travel Partners Inc.',
      role: 'travel_company',
      phone: '+1-555-0005'
    }
  ];

  defaultUsers.forEach(user => {
    const hashedPassword = bcrypt.hashSync(user.password, 10);
    db.run(
      `INSERT OR IGNORE INTO users (email, password, name, role, phone) VALUES (?, ?, ?, ?, ?)`,
      [user.email, hashedPassword, user.name, user.role, user.phone]
    );
  });

  // Insert sample rooms
  const sampleRooms = [
    {
      number: '101',
      type: 'standard',
      capacity: 2,
      price: 150.00,
      amenities: JSON.stringify(['WiFi', 'TV', 'AC', 'Mini Bar']),
      floor: 1
    },
    {
      number: '102',
      type: 'deluxe',
      capacity: 3,
      price: 220.00,
      amenities: JSON.stringify(['WiFi', 'TV', 'AC', 'Mini Bar', 'Balcony', 'Room Service']),
      floor: 1
    },
    {
      number: '201',
      type: 'suite',
      capacity: 4,
      price: 350.00,
      amenities: JSON.stringify(['WiFi', 'TV', 'AC', 'Mini Bar', 'Balcony', 'Room Service', 'Kitchenette']),
      status: 'occupied',
      floor: 2
    },
    {
      number: '301',
      type: 'residential',
      capacity: 6,
      price: 500.00,
      amenities: JSON.stringify(['WiFi', 'TV', 'AC', 'Mini Bar', 'Balcony', 'Room Service', 'Full Kitchen', 'Living Room']),
      floor: 3
    }
  ];

  sampleRooms.forEach(room => {
    db.run(
      `INSERT OR IGNORE INTO rooms (number, type, capacity, price, amenities, status, floor) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [room.number, room.type, room.capacity, room.price, room.amenities, room.status || 'available', room.floor]
    );
  });

  console.log('✅ Default data inserted');
};

export { db };