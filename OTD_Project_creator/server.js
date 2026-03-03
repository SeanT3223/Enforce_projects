const express = require('express');
const cors = require('cors');
const multer = require('multer');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');
const os = require('os');

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'upload-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || path.extname(file.originalname) === '.csv') {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed!'), false);
    }
  }
});

// Function to get network IP address
function getNetworkIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const interface of interfaces[name]) {
      if (interface.family === 'IPv4' && !interface.internal) {
        return interface.address;
      }
    }
  }
  return 'localhost';
}

// API Endpoint: Upload and process CSV file
app.post('/api/upload', upload.single('csvFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' });
    }

    console.log(`Processing file: ${req.file.filename}`);

    // Parse CSV file
    // Note: First line is title row, second line is headers, third+ are data
    const results = [];
    const readline = require('readline');
    const fileStream = fs.createReadStream(req.file.path);
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    let lines = [];
    rl.on('line', (line) => {
      lines.push(line);
    });

    rl.on('close', () => {
      // Skip first line (title), use rest (headers + data)
      const csvData = lines.slice(1).join('\n');

      // Create a temporary stream from the modified CSV data
      const { Readable } = require('stream');
      const stream = Readable.from([csvData]);

      stream
        .pipe(csv())
        .on('data', (data) => results.push(data))
        .on('end', () => {
          console.log(`Parsed ${results.length} rows from CSV`);

          // Clean up uploaded file
          fs.unlinkSync(req.file.path);

          // Return parsed data
          res.json({
            success: true,
            message: `CSV parsed successfully! Found ${results.length} tasks.`,
            data: results,
            count: results.length
          });
        })
        .on('error', (error) => {
          console.error('Error parsing CSV:', error);

          // Clean up uploaded file
          if (fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
          }

          res.status(500).json({
            success: false,
            error: error.message
          });
        });
    });

  } catch (error) {
    console.error('Error processing file:', error);

    // Clean up uploaded file if it exists
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// API Endpoint: Create tasks in Kantata
app.post('/api/create-tasks', express.json(), async (req, res) => {
  try {
    const { projectName, tasks } = req.body;

    if (!projectName || !tasks || !Array.isArray(tasks)) {
      return res.status(400).json({
        success: false,
        error: 'Project name and tasks array required'
      });
    }

    console.log(`Creating ${tasks.length} tasks in project: ${projectName}`);

    // Call Python script to create tasks via Kantata API
    const { spawn } = require('child_process');
    const pythonProcess = spawn('python', [
      path.join(__dirname, 'kantata_api.py'),
      projectName,
      JSON.stringify(tasks)
    ]);

    let output = '';
    let errorOutput = '';

    pythonProcess.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log(`Kantata API: ${text.trim()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
      errorOutput += data.toString();
      console.error(`Kantata API Error: ${data.toString()}`);
    });

    pythonProcess.on('close', (code) => {
      if (code === 0) {
        try {
          // Parse the last line as JSON result
          const lines = output.trim().split('\n');
          const resultLine = lines[lines.length - 1];
          const result = JSON.parse(resultLine);

          res.json({
            success: true,
            ...result
          });
        } catch (e) {
          res.json({
            success: true,
            message: 'Tasks created successfully',
            output: output
          });
        }
      } else {
        res.status(500).json({
          success: false,
          error: errorOutput || `Python script exited with code ${code}`,
          output: output
        });
      }
    });

  } catch (error) {
    console.error('Error creating tasks:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Root route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
const PORT = process.env.PORT || 5010;
app.listen(PORT, '0.0.0.0', () => {
  const networkIP = getNetworkIP();
  console.log(`\n🚀 OTD Project Creator is running`);
  console.log(`\n📊 Access the app:`);
  console.log(`   Local:   http://localhost:${PORT}`);
  console.log(`   Network: http://${networkIP}:${PORT}`);
  console.log(`\n📁 Uploads folder: uploads/\n`);
});
