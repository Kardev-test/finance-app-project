// database.js
const { Pool } = require('pg'); // Import the Pool class from the pg library
require('dotenv').config(); // Ensure we have access to our environment variables

// TEMPORARY DEBUG LINE - Let's see what the password value is
console.log("DB_PASSWORD from .env is:", process.env.DB_PASSWORD);
console.log("Type of password is:", typeof process.env.DB_PASSWORD);

// Create a new Pool instance to manage our database connections.
// We pass it a configuration object pulled from our .env file.
const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

// This is a simple test function to check if the connection works.
const testConnection = async () => {
  try {
    // Try to get a client from the pool and run a simple query
    const client = await pool.connect();
    const result = await client.query('SELECT NOW() as current_time');
    console.log('✅ Database connected successfully! Current time from DB:', result.rows[0].current_time);
    client.release(); // It's important to release the client back to the pool
  } catch (error) {
    console.error('❌ Database connection error:', error.message);
  }
};

// Export the pool and the test function so we can use them in other files (like app.js)
module.exports = {
  pool,
  testConnection
};