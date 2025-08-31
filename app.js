// app.js - CORRECTED ORDER
require('dotenv').config(); // Loads variables from .env file - MUST BE FIRST!
const express = require('express');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { testConnection, pool } = require('./database');
const Razorpay = require('razorpay');

// Now it's safe to use process.env
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const app = express();
const port = process.env.PORT || 3000;
// ... the rest of your code remains the same
// Middleware to parse JSON bodies in requests
app.use(express.json());

const path = require('path'); // Add this at the top with other requires
app.use(session({
  secret: process.env.SESSION_SECRET || 'finance-app-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 24 * 60 * 60 * 1000 } // 24 hours
}));

// User Registration
app.post('/signup', async (req, res) => {
  try {
    const { email, mobile, password } = req.body;
    const passwordHash = await bcrypt.hash(password, 10);
    
    const query = `
      INSERT INTO users (email, mobile, password_hash) 
      VALUES ($1, $2, $3) RETURNING id, email, mobile
    `;
    const values = [email, mobile, passwordHash];
    const result = await pool.query(query, values);
    
    req.session.userId = result.rows[0].id; // Auto-login after signup
    res.json({ message: 'User created successfully!', user: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') { // Unique violation
      res.status(400).json({ error: 'User already exists with this email/mobile' });
    } else {
      res.status(500).json({ error: error.message });
    }
  }
});

// User Login
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const query = 'SELECT * FROM users WHERE email = $1 OR mobile = $1';
    const result = await pool.query(query, [email]);
    
    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'User not found' });
    }
    
    const user = result.rows[0];
    const validPassword = await bcrypt.compare(password, user.password_hash);
    
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid password' });
    }
    
    req.session.userId = user.id;
    res.json({ message: 'Login successful!', user: { id: user.id, email: user.email, mobile: user.mobile } });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// User Logout
app.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ message: 'Logout successful!' });
});

// Middleware to check if user is authenticated
const requireAuth = (req, res, next) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to access this resource' });
  }
  next();
};

// Protected route example
app.get('/profile', requireAuth, async (req, res) => {
  try {
    const query = 'SELECT id, email, mobile, created_at FROM users WHERE id = $1';
    const result = await pool.query(query, [req.session.userId]);
    res.json({ user: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve the admin panel HTML file
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

// Route to create a Razorpay order AND save it to our database
app.post('/create-order', async (req, res) => {
  // We'll use a database client from the pool for this entire request
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); // Start a database transaction

    const { amount, currency = 'INR' } = req.body;
    const receipt = "order_rcptid_" + Math.random().toString(36).substring(7);

    const options = { amount, currency, receipt };
    const razorpayOrder = await razorpay.orders.create(options);

    // ✅ NEW CODE: Save the order to our own database
    const insertOrderQuery = `
      INSERT INTO orders (order_id, amount, currency, receipt, status)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *`;
    const values = [razorpayOrder.id, amount, currency, receipt, 'created'];
    const dbResult = await client.query(insertOrderQuery, values);
    const savedOrder = dbResult.rows[0]; // The order we just saved

    await client.query('COMMIT'); // Make the changes permanent

    res.json({
      id: razorpayOrder.id,
      currency: razorpayOrder.currency,
      amount: razorpayOrder.amount,
      message: 'Order created and saved successfully!',
      // Send back the database record too for confirmation
      database_record: savedOrder
    });

  } catch (error) {
    await client.query('ROLLBACK'); // Undo the changes on error
    console.error('Error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    client.release(); // Always release the client back to the pool
  }
});


// Admin Route: Get all orders from the database
app.get('/admin/orders', async (req, res) => {
  try {
    const query = 'SELECT * FROM orders ORDER BY created_at DESC'; // Get all orders, newest first
    const result = await pool.query(query);

    res.json({
      message: 'Orders retrieved successfully!',
      count: result.rowCount,
      orders: result.rows
    });

  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: error.message });
  }
});

// Admin Route: Update the status of a specific order
app.put('/admin/orders/:id', async (req, res) => {
  const orderId = req.params.id; // Get the ID from the URL
  const { status } = req.body;   // Get the new status from the request body

  // Basic validation
  if (!status) {
    return res.status(400).json({ error: 'Status is required' });
  }

  try {
    const query = 'UPDATE orders SET status = $1 WHERE id = $2 RETURNING *';
    const values = [status, orderId];
    const result = await pool.query(query, values);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    res.json({
      message: 'Order updated successfully!',
      order: result.rows[0]
    });

  } catch (error) {
    console.error('Error updating order:', error);
    res.status(500).json({ error: error.message });
  }
});

// Admin Route: Delete a specific order
app.delete('/admin/orders/:id', async (req, res) => {
  const orderId = req.params.id; // Get the ID from the URL

  try {
    const query = 'DELETE FROM orders WHERE id = $1 RETURNING *';
    const values = [orderId];
    const result = await pool.query(query, values);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    res.json({
      message: 'Order deleted successfully!',
      deleted_order: result.rows[0]
    });

  } catch (error) {
    console.error('Error deleting order:', error);
    res.status(500).json({ error: error.message });
  }
});

// Start the server
// Start the server
app.listen(port, () => {
  console.log(`Server is listening on port ${port}`);
  testConnection(); // This will run our DB connection test as soon as the server is up.
});