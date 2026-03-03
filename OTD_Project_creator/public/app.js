let selectedFile = null;
let csvData = null;

// Handle file input change
document.getElementById('fileInput').addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (file) {
        handleFile(file);
    }
});

// Handle drag and drop
const uploadArea = document.getElementById('uploadArea');

uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.classList.add('dragover');
});

uploadArea.addEventListener('dragleave', () => {
    uploadArea.classList.remove('dragover');
});

uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.classList.remove('dragover');

    const file = e.dataTransfer.files[0];
    if (file && file.name.endsWith('.csv')) {
        handleFile(file);
    } else {
        alert('Please upload a CSV file');
    }
});

uploadArea.addEventListener('click', (e) => {
    // Don't trigger if clicking the button itself
    if (e.target.tagName !== 'BUTTON') {
        document.getElementById('fileInput').click();
    }
});

function handleFile(file) {
    selectedFile = file;

    // Show file info
    document.getElementById('fileName').textContent = file.name;
    document.getElementById('fileInfo').style.display = 'block';
    document.getElementById('uploadBtn').disabled = false;

    // Hide previous results
    document.getElementById('results').style.display = 'none';
    document.getElementById('dataPreview').style.display = 'none';
}

function clearFile() {
    selectedFile = null;
    csvData = null;
    document.getElementById('fileInput').value = '';
    document.getElementById('fileInfo').style.display = 'none';
    document.getElementById('uploadBtn').disabled = true;
    document.getElementById('results').style.display = 'none';
    document.getElementById('dataPreview').style.display = 'none';
    document.getElementById('kantataSection').style.display = 'none';
}

async function uploadFile() {
    if (!selectedFile) {
        alert('Please select a file first');
        return;
    }

    const formData = new FormData();
    formData.append('csvFile', selectedFile);

    // Show loading
    document.getElementById('loading').style.display = 'flex';

    try {
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        // Hide loading
        document.getElementById('loading').style.display = 'none';

        if (result.success) {
            // Store CSV data for later use
            csvData = result.data;

            // Show success message
            document.getElementById('resultContent').innerHTML = `
                <div class="success-message">
                    <strong>✓ Success!</strong><br>
                    ${result.message}
                </div>
            `;
            document.getElementById('results').style.display = 'block';

            // Show data preview
            if (result.data && result.data.length > 0) {
                displayDataPreview(result.data);
            }

            // Show Kantata section
            document.getElementById('kantataSection').style.display = 'block';
        } else {
            // Show error message
            document.getElementById('resultContent').innerHTML = `
                <div class="error-message">
                    <strong>✗ Error!</strong><br>
                    ${result.error}
                </div>
            `;
            document.getElementById('results').style.display = 'block';
        }
    } catch (error) {
        // Hide loading
        document.getElementById('loading').style.display = 'none';

        // Show error message
        document.getElementById('resultContent').innerHTML = `
            <div class="error-message">
                <strong>✗ Error!</strong><br>
                ${error.message}
            </div>
        `;
        document.getElementById('results').style.display = 'block';
    }
}

function displayDataPreview(data) {
    if (data.length === 0) return;

    // Get column headers
    const headers = Object.keys(data[0]);

    // Create table HTML
    let tableHtml = '<div class="data-table"><table><thead><tr>';
    headers.forEach(header => {
        tableHtml += `<th>${header}</th>`;
    });
    tableHtml += '</tr></thead><tbody>';

    // Add rows (limit to first 10 for preview)
    const previewData = data.slice(0, 10);
    previewData.forEach(row => {
        tableHtml += '<tr>';
        headers.forEach(header => {
            tableHtml += `<td>${row[header] || ''}</td>`;
        });
        tableHtml += '</tr>';
    });

    tableHtml += '</tbody></table></div>';

    if (data.length > 10) {
        tableHtml += `<p style="margin-top: 15px; color: #666;">Showing first 10 of ${data.length} rows</p>`;
    }

    document.getElementById('previewContent').innerHTML = tableHtml;
    document.getElementById('dataPreview').style.display = 'block';
}

async function createTasks() {
    const projectName = document.getElementById('projectName').value.trim();

    if (!projectName) {
        alert('Please enter a Kantata project name');
        return;
    }

    if (!csvData || csvData.length === 0) {
        alert('No CSV data available. Please upload a CSV file first.');
        return;
    }

    // Show loading
    document.getElementById('loading').querySelector('p').textContent = 'Creating tasks in Kantata...';
    document.getElementById('loading').style.display = 'flex';

    try {
        const response = await fetch('/api/create-tasks', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                projectName: projectName,
                tasks: csvData
            })
        });

        const result = await response.json();

        // Hide loading
        document.getElementById('loading').style.display = 'none';

        if (result.success) {
            // Show success message with details
            let message = `<div class="success-message">
                <strong>✓ Tasks Created Successfully!</strong><br>
                Project: ${projectName}<br>
                Created: ${result.created || 0} tasks<br>
                Failed: ${result.failed || 0} tasks
            </div>`;

            // Show failed tasks if any
            if (result.failed_tasks && result.failed_tasks.length > 0) {
                message += '<div class="error-message" style="margin-top: 15px;"><strong>Failed Tasks:</strong><ul style="margin-top: 10px;">';
                result.failed_tasks.forEach(task => {
                    message += `<li>${task.title}: ${task.reason}</li>`;
                });
                message += '</ul></div>';
            }

            document.getElementById('resultContent').innerHTML = message;
            document.getElementById('results').style.display = 'block';

            // Scroll to results
            document.getElementById('results').scrollIntoView({ behavior: 'smooth' });
        } else {
            // Show error message
            document.getElementById('resultContent').innerHTML = `
                <div class="error-message">
                    <strong>✗ Error Creating Tasks!</strong><br>
                    ${result.error || 'Unknown error occurred'}
                    ${result.output ? `<pre style="margin-top: 10px; background: #f5f5f5; padding: 10px; border-radius: 5px; overflow-x: auto;">${result.output}</pre>` : ''}
                </div>
            `;
            document.getElementById('results').style.display = 'block';
        }
    } catch (error) {
        // Hide loading
        document.getElementById('loading').style.display = 'none';

        // Show error message
        document.getElementById('resultContent').innerHTML = `
            <div class="error-message">
                <strong>✗ Error!</strong><br>
                ${error.message}
            </div>
        `;
        document.getElementById('results').style.display = 'block';
    }
}
