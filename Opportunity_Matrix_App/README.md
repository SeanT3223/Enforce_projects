# Opportunity Matrix Generator

Web application that automatically generates PowerPoint Opportunity Matrix slides from Excel data.

## Features

- Upload Excel files with opportunity data
- Automatically categorizes opportunities into 4 quadrants:
  - **Sweet Spot**: High value + Quick implementation
  - **Strategic Investment**: High value + Long implementation
  - **Low Hanging Fruit**: Medium value + Quick implementation
  - **Upside Down**: Low value + Low effort
- Smart positioning algorithm avoids overlaps
- Adds category icons (People, Process, Technology, Org Structure)
- Instant PowerPoint download

## Required Excel Columns

Your Excel file must have these columns:
1. **Opportunity Title** - Name of the opportunity
2. **Win Type (Q/M/L)** - Implementation time (Quick/Medium/Long)
3. **ROI Impact (L/M/H)** - Business value (Low/Medium/High)
4. **People, Technology, Process, Org Structure** - Category for icon

## Installation

```bash
npm install
```

## Running the App

### Development
```bash
npm start
```

### Production (PM2)
```bash
pm2 start ecosystem.config.js
```

The app runs on port 5009 by default.

## Usage

1. Navigate to `http://localhost:5009`
2. Upload your Excel file
3. Click "Generate PowerPoint"
4. Download the completed PowerPoint slide

## Tech Stack

- **Backend**: Node.js + Express
- **File Upload**: Multer
- **Excel Processing**: xlsx
- **PowerPoint Generation**: pptxgenjs
- **Frontend**: Vanilla JavaScript

## Integration with Enforce Hub

This app is integrated into the Enforce Hub at `http://YOUR_APP_SERVER_HOST:5007` and can be accessed directly at `http://YOUR_APP_SERVER_HOST:5009`.

## File Structure

```
Opportunity_Matrix_App/
├── server.js              # Main server file
├── package.json           # Dependencies
├── ecosystem.config.js    # PM2 configuration
├── public/
│   ├── index.html        # Frontend interface
│   ├── uploads/          # Temporary upload storage
│   ├── outputs/          # Generated PowerPoints
│   └── legend_images/    # Category icons
│       ├── People.png
│       ├── Process.png
│       ├── Technology.png
│       └── Org Structure.png
```

## API Endpoint

### POST /api/generate
Uploads Excel file and generates PowerPoint

**Request**: Multipart form data with `excelFile` field

**Response**:
```json
{
  "success": true,
  "message": "PowerPoint generated successfully!",
  "downloadUrl": "/outputs/output-1234567890.pptx",
  "stats": {
    "Sweet Spot": 5,
    "Strategic Investment": 3,
    "Low Hanging Fruit": 7,
    "Upside Down": 2
  }
}
```
