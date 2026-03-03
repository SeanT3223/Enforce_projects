const express = require('express');
const cors = require('cors');
const multer = require('multer');
const XLSX = require('xlsx');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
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
    cb(null, 'public/uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'input-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        file.mimetype === 'application/vnd.ms-excel') {
      cb(null, true);
    } else {
      cb(new Error('Only Excel files (.xlsx, .xls) are allowed!'), false);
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

// Categorization logic (replicating Excel formulas)
function categorizeOpportunities(data) {
  const categorized = {
    'Sweet Spot': [],
    'Strategic Investment': [],
    'Low Hanging Fruit': [],
    'Upside Down': []
  };

  data.forEach(row => {
    const title = row['Opportunity Title'];
    const winType = row['Win Type (Q/M/L)'];
    const roiImpact = row['ROI Impact (L/M/H)'];
    const legend = row['People, Technology, Process, Org Structure'];

    if (!title || !winType || !roiImpact) return;

    // Sweet Spot: (Q,H) or (Q,M)
    if ((winType === 'Q' && roiImpact === 'H') || (winType === 'Q' && roiImpact === 'M')) {
      categorized['Sweet Spot'].push({ title, legend });
    }
    // Strategic Investment: (L,H) or (M,H) or (L,M)
    else if ((winType === 'L' && roiImpact === 'H') || (winType === 'M' && roiImpact === 'H') || (winType === 'L' && roiImpact === 'M')) {
      categorized['Strategic Investment'].push({ title, legend });
    }
    // Low Hanging Fruit: (Q,L) or (M,M)
    else if ((winType === 'Q' && roiImpact === 'L') || (winType === 'M' && roiImpact === 'M')) {
      categorized['Low Hanging Fruit'].push({ title, legend });
    }
    // Upside Down: (L,L) or (M,L)
    else if ((winType === 'L' && roiImpact === 'L') || (winType === 'M' && roiImpact === 'L')) {
      categorized['Upside Down'].push({ title, legend });
    }
  });

  return categorized;
}

// Check if two boxes overlap
function overlaps(box1, box2) {
  return !(box1.x + box1.w <= box2.x ||
           box1.x >= box2.x + box2.w ||
           box1.y + box1.h <= box2.y ||
           box1.y >= box2.y + box2.h);
}

// Generate random position within quadrant avoiding overlaps
function getRandomPosition(quadrantBounds, boxSize, placedBoxes, centralBox, maxRetries = 10000) {
  for (let i = 0; i < maxRetries; i++) {
    const x = quadrantBounds.x + Math.random() * (quadrantBounds.w - boxSize.w);
    const y = quadrantBounds.y + Math.random() * (quadrantBounds.h - boxSize.h);

    const newBox = { x, y, w: boxSize.w, h: boxSize.h };

    // Check if it overlaps with central text
    if (centralBox && overlaps(newBox, centralBox)) {
      continue;
    }

    // Check if it overlaps with other placed boxes
    let hasOverlap = false;
    for (const placedBox of placedBoxes) {
      if (overlaps(newBox, placedBox)) {
        hasOverlap = true;
        break;
      }
    }

    if (!hasOverlap) {
      return { x, y };
    }
  }

  return null; // Failed to find position
}

// Preprocess Excel file to add classification columns
function preprocessExcel(excelPath) {
  return new Promise((resolve, reject) => {
    console.log('Preprocessing Excel file...');
    const pythonProcess = spawn('python', [
      path.join(__dirname, 'preprocess_excel.py'),
      excelPath
    ]);

    let output = '';
    let errorOutput = '';

    pythonProcess.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log(`Preprocess: ${text.trim()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
      errorOutput += data.toString();
      console.error(`Preprocess Error: ${data.toString()}`);
    });

    pythonProcess.on('close', (code) => {
      if (code === 0) {
        console.log('Excel preprocessing completed successfully');
        resolve(output);
      } else {
        console.error(`Preprocessing failed with code ${code}`);
        reject(new Error(errorOutput || `Preprocessing script exited with code ${code}`));
      }
    });
  });
}

// Generate PowerPoint using Python script
function generatePowerPointWithPython(excelPath, outputPath, templatePath, legendImagesDir) {
  return new Promise((resolve, reject) => {
    const pythonProcess = spawn('python', [
      path.join(__dirname, 'generate_pptx.py'),
      excelPath,
      outputPath,
      templatePath,
      legendImagesDir
    ]);

    let output = '';
    let errorOutput = '';

    pythonProcess.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log(`Python: ${text.trim()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
      errorOutput += data.toString();
      console.error(`Python Error: ${data.toString()}`);
    });

    pythonProcess.on('close', (code) => {
      if (code === 0) {
        console.log('Python script completed successfully');
        resolve(output);
      } else {
        console.error(`Python script failed with code ${code}`);
        reject(new Error(errorOutput || `Python script exited with code ${code}`));
      }
    });
  });
}

// API Endpoint: Upload and process Excel file
app.post('/api/generate', upload.single('excelFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' });
    }

    console.log(`Processing file: ${req.file.filename}`);

    // Step 1: Preprocess Excel file to add classification columns
    await preprocessExcel(req.file.path);

    // Step 2: Read Excel file to get stats
    const workbook = XLSX.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet);

    console.log(`Read ${data.length} rows from Excel`);

    // Categorize opportunities for stats
    const categorized = categorizeOpportunities(data);
    console.log('Categorized opportunities:', Object.keys(categorized).map(k => `${k}: ${categorized[k].length}`).join(', '));

    // Generate unique output filename
    const outputFilename = `output-${Date.now()}.pptx`;
    const outputPath = path.join(__dirname, 'public', 'outputs', outputFilename);

    // Paths for Python script
    const templatePath = path.join(__dirname, 'DEFAULT_TEMPLATE.pptx');
    const legendImagesDir = path.join(__dirname, 'public', 'legend_images');

    // Step 3: Generate PowerPoint using Python script
    await generatePowerPointWithPython(req.file.path, outputPath, templatePath, legendImagesDir);

    // Clean up uploaded Excel file
    fs.unlinkSync(req.file.path);

    // Return download link
    res.json({
      success: true,
      message: 'PowerPoint generated successfully!',
      downloadUrl: `/outputs/${outputFilename}`,
      stats: {
        'Sweet Spot': categorized['Sweet Spot'].length,
        'Strategic Investment': categorized['Strategic Investment'].length,
        'Low Hanging Fruit': categorized['Low Hanging Fruit'].length,
        'Upside Down': categorized['Upside Down'].length
      }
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

// Root route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
const PORT = process.env.PORT || 5009;
app.listen(PORT, '0.0.0.0', () => {
  const networkIP = getNetworkIP();
  console.log(`\n🚀 Opportunity Matrix App is running`);
  console.log(`\n📊 Access the app:`);
  console.log(`   Local:   http://localhost:${PORT}`);
  console.log(`   Network: http://${networkIP}:${PORT}`);
  console.log(`\n📁 Uploads folder: public/uploads/`);
  console.log(`📁 Outputs folder: public/outputs/\n`);
});
