-- Create Ticket_Type_Averages table in Enforce_Analytics database
-- This table stores the average hours per ticket type, calculated from closed tickets
-- Used for capacity planning allocation: Avg Hours × Open Ticket Count = Allocated Hours

USE Enforce_Analytics;

-- Drop table if exists (for clean recreation)
DROP TABLE IF EXISTS Ticket_Type_Averages;

-- Create the table
CREATE TABLE Ticket_Type_Averages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_type VARCHAR(100) NOT NULL UNIQUE,  -- The Type field from All_tickets (domain)
    avg_hours_per_ticket DECIMAL(10, 2) NOT NULL DEFAULT 0,  -- Average hours spent on this ticket type
    total_hours_billed DECIMAL(12, 2) NOT NULL DEFAULT 0,  -- Total hours billed to closed tickets of this type
    closed_ticket_count INT NOT NULL DEFAULT 0,  -- Number of closed tickets used in calculation
    min_hours DECIMAL(10, 2) DEFAULT 0,  -- Minimum hours for a ticket of this type
    max_hours DECIMAL(10, 2) DEFAULT 0,  -- Maximum hours for a ticket of this type
    median_hours DECIMAL(10, 2) DEFAULT 0,  -- Median hours for a ticket of this type
    stddev_hours DECIMAL(10, 2) DEFAULT 0,  -- Standard deviation of hours
    data_start_date DATE NOT NULL,  -- Start date for data collection (e.g., 2025-01-01)
    data_end_date DATE NOT NULL,  -- End date for data collection
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,  -- Any notes about this calculation
    INDEX idx_ticket_type (ticket_type),
    INDEX idx_last_updated (last_updated)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Create a history table to track changes over time
DROP TABLE IF EXISTS Ticket_Type_Averages_History;

CREATE TABLE Ticket_Type_Averages_History (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_type VARCHAR(100) NOT NULL,
    avg_hours_per_ticket DECIMAL(10, 2) NOT NULL,
    total_hours_billed DECIMAL(12, 2) NOT NULL,
    closed_ticket_count INT NOT NULL,
    snapshot_date DATE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ticket_type_date (ticket_type, snapshot_date),
    INDEX idx_snapshot_date (snapshot_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Grant permissions if needed (adjust user as necessary)
-- GRANT SELECT, INSERT, UPDATE ON Enforce_Analytics.Ticket_Type_Averages TO 'YOUR_DB_USER'@'%';
-- GRANT SELECT, INSERT ON Enforce_Analytics.Ticket_Type_Averages_History TO 'YOUR_DB_USER'@'%';

SELECT 'Ticket_Type_Averages tables created successfully!' as status;
