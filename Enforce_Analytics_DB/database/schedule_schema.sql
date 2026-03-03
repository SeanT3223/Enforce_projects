-- Consultant Schedule Table
-- Similar to capacity plan but for scheduling consultant availability and assignments

CREATE TABLE IF NOT EXISTS Consultant_Schedule (
  schedule_id INT PRIMARY KEY AUTO_INCREMENT,
  consultant_name VARCHAR(255) NOT NULL,
  schedule_date DATE NOT NULL,
  hours_scheduled DECIMAL(10,2) DEFAULT 0,
  hours_available DECIMAL(10,2) DEFAULT 0,
  schedule_type ENUM('WORKING', 'PTO', 'TRAVEL', 'TRAINING', 'PROJECT', 'OTHER') DEFAULT 'WORKING',
  project_name VARCHAR(255),
  task_description TEXT,
  status ENUM('SCHEDULED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') DEFAULT 'SCHEDULED',
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by VARCHAR(255),

  INDEX idx_consultant (consultant_name),
  INDEX idx_date (schedule_date),
  INDEX idx_status (status),
  INDEX idx_type (schedule_type),
  INDEX idx_consultant_date (consultant_name, schedule_date),

  CONSTRAINT fk_consultant
    FOREIGN KEY (consultant_name)
    REFERENCES Consultant_Activity(consultant_name)
    ON DELETE CASCADE
    ON UPDATE CASCADE
);

-- View for weekly schedule summary (similar to capacity plan summary)
CREATE OR REPLACE VIEW Weekly_Schedule_Summary AS
SELECT
  consultant_name,
  YEARWEEK(schedule_date, 1) as year_week,
  DATE(DATE_SUB(schedule_date, INTERVAL WEEKDAY(schedule_date) DAY)) as week_start_date,
  SUM(CASE WHEN schedule_type = 'WORKING' THEN hours_scheduled ELSE 0 END) as working_hours,
  SUM(CASE WHEN schedule_type = 'PTO' THEN hours_scheduled ELSE 0 END) as pto_hours,
  SUM(CASE WHEN schedule_type = 'TRAVEL' THEN hours_scheduled ELSE 0 END) as travel_hours,
  SUM(CASE WHEN schedule_type = 'TRAINING' THEN hours_scheduled ELSE 0 END) as training_hours,
  SUM(CASE WHEN schedule_type = 'PROJECT' THEN hours_scheduled ELSE 0 END) as project_hours,
  SUM(hours_scheduled) as total_scheduled_hours,
  SUM(hours_available) as total_available_hours,
  COUNT(DISTINCT schedule_date) as days_scheduled
FROM Consultant_Schedule
WHERE status != 'CANCELLED'
GROUP BY consultant_name, YEARWEEK(schedule_date, 1);

-- View for monthly schedule summary
CREATE OR REPLACE VIEW Monthly_Schedule_Summary AS
SELECT
  consultant_name,
  DATE_FORMAT(schedule_date, '%Y-%m') as year_month,
  DATE(DATE_SUB(schedule_date, INTERVAL DAY(schedule_date)-1 DAY)) as month_start_date,
  SUM(CASE WHEN schedule_type = 'WORKING' THEN hours_scheduled ELSE 0 END) as working_hours,
  SUM(CASE WHEN schedule_type = 'PTO' THEN hours_scheduled ELSE 0 END) as pto_hours,
  SUM(CASE WHEN schedule_type = 'TRAVEL' THEN hours_scheduled ELSE 0 END) as travel_hours,
  SUM(CASE WHEN schedule_type = 'TRAINING' THEN hours_scheduled ELSE 0 END) as training_hours,
  SUM(CASE WHEN schedule_type = 'PROJECT' THEN hours_scheduled ELSE 0 END) as project_hours,
  SUM(hours_scheduled) as total_scheduled_hours,
  SUM(hours_available) as total_available_hours,
  COUNT(DISTINCT schedule_date) as days_scheduled
FROM Consultant_Schedule
WHERE status != 'CANCELLED'
GROUP BY consultant_name, DATE_FORMAT(schedule_date, '%Y-%m');
