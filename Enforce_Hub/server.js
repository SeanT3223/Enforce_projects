const express = require('express');
const cors = require('cors');

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Debug middleware to log all requests
app.use((req, res, next) => {
  console.log(`*** REQUEST: ${req.method} ${req.path} from ${req.ip}`);
  next();
});

// Root route - redirect to homepage
app.get('/', (req, res) => {
  console.log('*** ROOT ROUTE HIT - Redirecting to homepage ***');
  res.redirect('/index.html');
});

// Serve static files
app.use(express.static('public'));

// Start server - bind to all interfaces
const PORT = process.env.PORT || 5007;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Enforce Hub server is running on port ${PORT}`);
  console.log(`Access the hub at: http://localhost:${PORT}`);
});