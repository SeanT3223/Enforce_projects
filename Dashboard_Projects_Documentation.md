# Dashboard Projects Documentation

> **Last Updated:** January 14, 2026
> **Server:** YOUR_DB_HOST (MySQL Database Server)
> **Local Machine:** Application Server (Windows 10)
> **Process Manager:** PM2

This document provides comprehensive context for all dashboard projects on the Application Server. It includes project descriptions, database schemas, batch files, and scheduled tasks.

---

## Table of Contents

1. [Overview](#overview)
2. [Projects](#projects)
   - [Capacity_plan](#1-capacity_plan)
   - [Lead_tracking](#2-lead_tracking)
   - [Opportunity_Matrix_App](#3-opportunity_matrix_app)
   - [OTD_Project_creator](#4-otd_project_creator)
   - [Project_Organization_DB](#5-project_organization_db)
   - [Sponsor_meetings_DB](#6-sponsor_meetings_db)
   - [Early_warning_system](#7-early_warning_system)
   - [Enforce_Hub](#8-enforce_hub)
   - [Enforce_Analytics_DB](#9-enforce_analytics_db)
   - [Enforce_Analytics (Python Scripts)](#10-enforce_analytics-python-scripts)
   - [client_hours_dashboard](#11-client_hours_dashboard)
   - [TAM_Dashboard](#12-tam_dashboard)
   - [VIP_Dashboard_SQL_ML](#13-vip_dashboard_sql_ml)
   - [Freshdesk_Scripts](#14-freshdesk_scripts)
   - [OPT Dashboard](#15-opt-dashboard)
   - [slackbot](#16-slackbot)
3. [Database Schemas](#database-schemas)
   - [Enforce_Analytics Database](#enforce_analytics-database)
   - [VIP_Tracking Database](#vip_tracking-database)
   - [Leads_Tracking Database](#leads_tracking-database)
   - [Optimization_DB Database](#optimization_db-database)
4. [Batch Files](#batch-files)
5. [Scheduled Tasks](#scheduled-tasks)
6. [PM2 Process Management](#pm2-process-management)
7. [Common Database Credentials](#common-database-credentials)

---

## Overview

### Technology Stack
- **Backend:** Node.js (Express), Python 3
- **Frontend:** HTML/CSS/JavaScript, React (for client_hours_dashboard)
- **Database:** MySQL 8.0
- **Process Manager:** PM2
- **External APIs:** Freshdesk, Kantata (formerly Mavenlink), Slack, Google Sheets

### Port Assignments
| Port | Project |
|------|---------|
| 5000 | client_hours_dashboard |
| 5001 | OPT Dashboard |
| 5002 | Sponsor_meetings_DB |
| 5003 | Early_warning_system WebApp |
| 5004 | Lead_tracking WebApp |
| 5005 | Enforce_Analytics_DB |
| 5006 | Project_Organization_DB |
| 5007 | Enforce_Hub |
| 5008 | Capacity_plan |
| 5009 | Opportunity_Matrix_App |
| 5010 | OTD_Project_creator |

---

## Projects

### 1. Capacity_plan

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Capacity_plan`
**Type:** Node.js Express Dashboard
**Port:** 5008
**Database:** Enforce_Analytics
**PM2 Name:** capacity-plan-dashboard

**Purpose:** Resource capacity planning dashboard. Displays consultant capacity, resource utilization, and allocation metrics organized by domain/business group. Supports ticket-based hour calculations with hybrid availability allocation.

**Key Files:**
- `server.js` - Main Express server
- `ecosystem.config.js` - PM2 configuration
- `controllers/validation.controller.simple.js` - Ticket/task validation logic
- `routes/capacity.routes.js` - API routes

**Environment Variables:**
- DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, PORT, NODE_ENV

**Startup:** `Capacity_plan_startup.bat`

---

### 2. Lead_tracking

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Lead_tracking`
**Type:** Hybrid (Python + Node.js)
**Port:** 5004
**Database:** Leads_Tracking
**PM2 Name:** lead-tracking-webapp

**Purpose:** Syncs lead data from Google Sheets to MySQL database, eliminating duplicates using fuzzy matching and MD5 hashing. Web interface for viewing and managing lead data.

**Key Files:**
- `Sheet_to_db.py` - Python data sync script (Google Sheets → MySQL)
- `WebApp/server.js` - Node.js web interface
- `WebApp/ecosystem.config.js` - PM2 configuration

**Features:**
- Google OAuth integration for Sheets access
- Fuzzywuzzy for duplicate detection
- Pandas for data processing
- Dayforce prospects and upsell tracking

**Startup:** `Lead_db_startup.bat`

---

### 3. Opportunity_Matrix_App

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Opportunity_Matrix_App`
**Type:** Node.js + Python
**Port:** 5009
**PM2 Name:** opportunity-matrix-app

**Purpose:** Generates Opportunity Matrix PowerPoint presentations from uploaded Excel data. Automates the creation of standardized PPTX slides for sales/business development.

**Key Files:**
- `server.js` - Express server with file upload handling
- `ecosystem.config.js` - PM2 configuration
- `generate_pptx.py` - PowerPoint generation script
- `preprocess_excel.py` - Excel data preprocessing

**Dependencies:**
- pptxgenjs (PowerPoint generation)
- XLSX (Excel parsing)
- multer (file uploads)

**Startup:** `Opportunity_Matrix_startup.bat`

---

### 4. OTD_Project_creator

**Path:** `c:\Users\YOUR_USERNAME\Desktop\OTD_Project_creator`
**Type:** Node.js Express Web App
**Port:** 5010
**PM2 Name:** OTD_Project_creator

**Purpose:** CSV upload tool for creating Kantata (Mavenlink) project tasks programmatically. Accepts CSV files with task definitions and synchronizes them with the Kantata API.

**Key Files:**
- `server.js` - Express server
- `ecosystem.config.js` - PM2 configuration
- `kantata_api.py` - Python API integration for Kantata

**Startup:** `start-webapp.bat`

---

### 5. Project_Organization_DB

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Project_Organization_DB`
**Type:** Node.js Express Dashboard
**Port:** 5006
**Database:** Enforce_Analytics
**PM2 Name:** project-organization-db

**Purpose:** Displays projects organized by business group with hours tracking, budget allocation, task completion percentages, and timeline metrics. Provides summary statistics per business group. Includes Excel export functionality.

**Key Files:**
- `server.js` - Express server with hardcoded DB credentials
- `public/app.js` - Frontend JavaScript with export functionality
- `public/index.html` - Dashboard UI

**Features:**
- Projects grouped by Business Group (VIP, MAS, IMP, OPT, etc.)
- Hours billed vs budget tracking
- Task completion percentages
- Excel export (uses SheetJS/xlsx library)

**Startup:** `Project_Organization_startup.bat`

---

### 6. Sponsor_meetings_DB

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Sponsor_meetings_DB`
**Type:** Node.js Express Dashboard
**Port:** 5002
**Database:** Enforce_Analytics
**PM2 Name:** sponsor-meetings-db

**Purpose:** Tracks sponsor meetings for projects, displaying project details with last sponsor call dates and contract timeline information. Uses dynamic schema detection for backward compatibility.

**Key Files:**
- `server.js` - Express server

**Startup:** `Sponsor_meetings_startup.bat`

---

### 7. Early_warning_system

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Early_warning_system`
**Type:** Python Slack Bot + Node.js WebApp
**Port:** 5003 (WebApp)
**Database:** Enforce_Analytics
**PM2 Name:** early-warning-system

**Purpose:** Monitors projects for warning conditions and sends Slack alerts to #early-warning channel. Uses state file to track previously sent notifications to avoid duplicates.

**Key Files:**
- `project_warning_slack_bot.py` - Main Python Slack bot
- `WebApp/server.js` - Web interface
- `WebApp/ecosystem.config.js` - PM2 configuration

**Batch Files:**
- `run-slack-bot.bat` - Runs the Slack notification bot
- `run-data-fetch.bat` - Fetches workspace data from Mavenlink

**Startup:** `start-webapp.bat`

---

### 8. Enforce_Hub

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Enforce_Hub`
**Type:** Node.js Express Portal
**Port:** 5007
**PM2 Name:** enforce-hub

**Purpose:** Central hub/portal application serving as a landing page and navigation center for other dashboards and applications.

**Key Files:**
- `server.js` - Express static file server
- `ecosystem.config.js` - PM2 configuration

**Startup:** `Enforce_Hub_startup.bat`

---

### 9. Enforce_Analytics_DB

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Enforce_Analytics_DB`
**Type:** Node.js Express Dashboard
**Port:** 5005
**Database:** Enforce_Analytics
**PM2 Name:** quarterly-performance-dashboard

**Purpose:** Main analytics dashboard for quarterly performance, items completion tracking, and consultant utilization metrics. Multi-tab interface with drill-down capabilities.

**Key Files:**
- `server.js` - Express server
- `ecosystem.config.js` - PM2 configuration
- `controllers/quarterly_performance.controller.js` - Quarterly metrics
- `controllers/items_completion.controller.js` - Items completion tracking
- `controllers/consultant_utilization.controller.js` - Consultant utilization

**API Endpoints:**
- `/api/quarterly` - Quarterly performance rankings
- `/api/items-completion` - Items completion data
- `/api/consultant-utilization` - Consultant utilization metrics

**Startup:** `Enforce_Analytics_DB_startup.bat`

---

### 10. Enforce_Analytics (Python Scripts)

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Enforce_Analytics`
**Type:** Python Data Pipeline
**Database:** Enforce_Analytics

**Purpose:** Comprehensive data sync and analytics pipeline for the Enforce business unit. Multiple scripts handle different data sources and calculations.

**Scripts:**

| Script | Purpose |
|--------|---------|
| `Enforce_Analytics_FD.py` | Freshdesk ticket data fetching and processing |
| `Enforce_analytics_ML.py` | Mavenlink data sync (workspaces, users, stories, projects, time entries) |
| `Enforce_Analytics_ML_Tasks.py` | Mavenlink task data sync |
| `Enforce_analytics_consultant_activity.py` | Maintains Consultant_Activity table with 60-day active consultants |
| `Enforce_analytics_ticket_lifespan.py` | Ticket lifecycle tracking and statistics |
| `Enforce_analytics_ticket_type_averages.py` | Average hours per ticket type calculations |
| `Enforce_analytics_pto_sync.py` | PTO calendar synchronization from Google Calendar |
| `Enforce_analytics_holiday_sync.py` | Company holiday calendar sync from Google Sheets |
| `Enforce_analytics_expected_due_dates.py` | Expected due date calculations |
| `check_task_execution.py` | Validates task execution status |
| `check_deleted_tickets.py` | Reconciles deleted Freshdesk tickets |

**Exclusion List (Enforce_analytics_consultant_activity.py):**
```python
EXCLUDED_CONSULTANTS = {
    'Leadership': [],
    'Management': ['Michael McKay', 'Taylor Denton', 'John Laverde'],
    'Inactive': []
}
```

**Batch Files:**
- `Enforce_analytics.bat` - Main daily sync (14 steps)
- `Enforce_analytics_monthly.bat` - Monthly full reconciliation
- `run_daily_correction_check.bat` - 90-day time entry correction sync

---

### 11. client_hours_dashboard

**Path:** `c:\Users\YOUR_USERNAME\Desktop\client_hours_dashboard`
**Type:** React + Node.js Full Stack
**Port:** 5000
**Database:** VIP_Tracking
**PM2 Name:** client-hours-dashboard (2 instances for load balancing)

**Purpose:** VIP Client Hours Dashboard for tracking billable hours, items completion, quarterly performance, and consultant utilization for VIP clients.

**Key Files:**
- `server/server.js` - Express backend
- `client/` - React frontend
- `ecosystem.config.js` - PM2 configuration (instances: 2)

**API Endpoints:**
- `/api/items-completion` - Items completion tracking
- `/api/quarterly` - Quarterly performance
- `/api/consultant-utilization` - Consultant utilization

**Deployment:** `deploy.bat` (builds React app, installs dependencies, starts PM2)

**Startup:** `run.bat`

---

### 12. TAM_Dashboard

**Path:** `c:\Users\YOUR_USERNAME\Desktop\TAM_Dashboard`
**Type:** Python Scripts (No Node.js)

**Purpose:** TAM (Total Account Management) dashboard automation. Fetches Freshdesk tickets and exports to CSV files for Power BI consumption.

**Key Files:**
- `Scripts/freshdesk_automation.py` - Main Freshdesk data fetch script
- `Scripts/freshdesk_automation.bat` - Batch file runner

**Output Files:**
- `Data/Updated Daily/Open_tickets.csv`
- `Data/Updated Daily/Closed_tickets.csv`

---

### 13. VIP_Dashboard_SQL_ML

**Path:** `c:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML`
**Type:** Python Data Pipeline
**Database:** VIP_Tracking

**Purpose:** VIP dashboard data aggregation and sync. Pulls data from Freshdesk and Mavenlink, processes it, and uploads to MySQL.

**Scripts:**

| Script | Purpose |
|--------|---------|
| `freshdesk_to_excel.py` | Freshdesk ticket export |
| `mavenlink_to_excel.py` | Kantata/Mavenlink project data export |
| `sync_clients_table.py` | Syncs Clients_Table from Kantata |
| `sync_ticket_type_averages.py` | Ticket type average calculations |
| `upload_excel_to_db.py` | Uploads processed Excel to database |

**Batch Files:**
- `run_scripts_15_days.bat` - 15-day data pull and upload
- `Update_Cache.bat` - Force refresh all caches
- `sync_clients_daily.bat` - Daily client table sync

---

### 14. Freshdesk_Scripts

**Path:** `c:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts`
**Type:** Python Standalone Scripts

**Purpose:** Automated Freshdesk ticket management tools.

**Scripts:**

| Script | Purpose |
|--------|---------|
| `ETC_Setter.py` | Calculates and updates ETC (Estimated Time to Complete) dates based on business days |
| `Hours_billed_setter.py` | Updates hours billed metrics on Freshdesk tickets |

**Batch Files:**
- `etc_setter.bat` - Daily ETC update
- `Hours_billed_morning.bat` - Morning hours sync (6:30 AM)
- `Hours_billed_midday.bat` - Midday hours sync (1:00 PM)
- `Hours_billed_afternoon.bat` - Afternoon hours sync (5:00 PM)

---

### 15. OPT Dashboard

**Path:** `c:\Users\YOUR_USERNAME\Desktop\OPT Dashboard`
**Type:** React + Node.js
**Port:** 5001
**Database:** Optimization_DB
**PM2 Name:** opt-dashboard (currently disabled)

**Purpose:** Optimization dashboard for resource optimization metrics and project phase tracking.

**Key Files:**
- `server/server.js` - Express backend
- `server/db.js` - Database connection
- `client/` - React frontend
- `ecosystem.config.js` - PM2 configuration

---

### 16. slackbot

**Path:** `c:\Users\YOUR_USERNAME\Desktop\slackbot`
**Type:** Python Slack Bot

**Purpose:** Client hours monitoring Slack bot. Monitors VIP_Tracking database for client hours anomalies and sends alerts to #vip-support channel.

**Key Files:**
- `slackbot/Slack_bot.py` - Main bot script
- `slackbot/Slackbot.bat` - Batch runner

**Features:**
- State file tracking for alert deduplication
- Hourly monitoring (runs every hour from 9:20 AM)

---

## Database Schemas

### Enforce_Analytics Database

**Tables (18 total):**

#### All_tickets
Primary ticket tracking table with Freshdesk data.
| Column | Type | Description |
|--------|------|-------------|
| Ticket_id | varchar(50) | PK - Freshdesk ticket ID |
| Subject | varchar(255) | Ticket subject |
| Tags | text | Comma-separated tags |
| Group | varchar(100) | Freshdesk group (VIP, MAS, etc.) |
| Agent | varchar(100) | Assigned agent name |
| Type | varchar(50) | Ticket type/domain |
| Status | varchar(50) | Current status |
| Company | varchar(255) | Client company name |
| Company_id | varchar(50) | Freshdesk company ID |
| Actual_hours | float | Hours billed |
| Hours_remaining | float | Estimated hours remaining |
| expected_due_date | date | Calculated ETC date |
| deleted_at | timestamp | Soft delete timestamp |

#### Company_Holidays
Company holiday calendar for business day calculations.
| Column | Type | Description |
|--------|------|-------------|
| id | int | PK auto_increment |
| holiday_name | varchar(255) | Name of holiday |
| holiday_date | date | Date of holiday (unique) |
| hours_off | decimal(4,2) | Hours off (default 8.00) |

#### Consultant_Activity
Active consultant roster with 60-day activity.
| Column | Type | Description |
|--------|------|-------------|
| consultant_id | varchar(50) | PK - Generated ID |
| consultant_name | varchar(255) | Full name |
| email | varchar(255) | Auto-generated email |
| domain | varchar(50) | Primary work domain |
| is_active | tinyint(1) | Active flag (1=active) |
| last_time_entry_date | date | Last logged time |
| total_hours_last_60_days | decimal(10,2) | Hours in last 60 days |

#### Mavenlink_Tasks
Kantata task data with domain assignments.
| Column | Type | Description |
|--------|------|-------------|
| Project_id | varchar(100) | Kantata project ID |
| Project Name | text | Project name |
| Company | varchar(255) | Client company |
| Task_id | varchar(100) | Task ID |
| Task_title | text | Task name |
| Owner | text | Task owner(s) |
| Status | varchar(100) | Task status |
| Domain | varchar(255) | Work domain |
| Business_Group | varchar(100) | Business group |
| deleted_at | timestamp | Soft delete |

#### Mavenlink_Time_Entries
Time tracking entries from Kantata.
| Column | Type | Description |
|--------|------|-------------|
| id | varchar(50) | PK - Time entry ID |
| date_performed | date | Date of work |
| project_name | varchar(255) | Project name |
| task_name | varchar(255) | Task name |
| hours | float | Hours logged |
| billable | varchar(10) | 'Yes' or 'No' |
| user_name | varchar(100) | Consultant name |
| workspace_id | varchar(50) | Kantata workspace ID |
| business_group | varchar(100) | Business group |
| deleted_at | timestamp | Soft delete |

#### Project_hours
Project-level hours and completion tracking.
| Column | Type | Description |
|--------|------|-------------|
| Project_id | varchar(255) | PK - Project ID |
| Project_name | varchar(500) | Project name |
| Hours_billed | float | Total hours billed |
| Hours_budget | float | Budget hours |
| is_active | tinyint | Active project flag |
| is_archived | tinyint | Archived flag |
| total_tasks | int | Total task count |
| completed_tasks | int | Completed task count |
| completion_percentage | decimal(5,2) | % complete |
| business_group | varchar(100) | Business group |
| last_sponsor_call | date | Last sponsor meeting |
| current_contract_start | date | Contract start |
| current_contract_end | date | Contract end |

#### PTO_Calendar
Consultant PTO tracking.
| Column | Type | Description |
|--------|------|-------------|
| id | int | PK auto_increment |
| consultant_name | varchar(100) | Consultant name |
| pto_date | date | PTO date |
| hours | decimal(4,2) | Hours off |
| pto_type | enum | Full Day/AM Only/PM Only/Partial |

#### Ticket_Type_Averages
Average hours per ticket type for ETC calculations.
| Column | Type | Description |
|--------|------|-------------|
| ticket_type | varchar(100) | Unique ticket type |
| avg_hours_per_ticket | decimal(10,2) | Average hours |
| total_hours_billed | decimal(12,2) | Total hours |
| closed_ticket_count | int | Sample size |
| median_hours | decimal(10,2) | Median hours |

**Other Tables:** Consultant_BGs, Domain_BGs, Summary_BGs, Mismatched_Time_Entries, Open_Tickets, Project_Company_Mapping, Projects_By_BG, Ticket_Lifespan_Detail, Ticket_Lifespan_Summary, Ticket_Type_Averages_History

---

### VIP_Tracking Database

**Tables (7 total):**

#### All_tickets
VIP group ticket data (similar structure to Enforce_Analytics.All_tickets).

#### Clients_Table
VIP client configuration.
| Column | Type | Description |
|--------|------|-------------|
| Client_id | varchar(20) | PK - Client ID |
| Client_Name | varchar(100) | Client name |
| Group | varchar(255) | Service group |
| Monthly_Hours | int | Contracted monthly hours |
| Hours_Rollover_Allowed | int | Max rollover hours |
| Hours_Renewal_DOM | int | Day of month for renewal |
| On_Hold | tinyint(1) | Hold status |
| Team_Lead | varchar(100) | Assigned team lead |

#### Monthly_Hours_Tracking
Monthly hours usage tracking.
| Column | Type | Description |
|--------|------|-------------|
| Tracking_id | int | PK |
| Client_id | varchar(20) | FK to Clients_Table |
| Month | int | Month (1-12) |
| Year | int | Year |
| Allocated_Hours | int | Hours allocated |
| Used_Hours | float | Hours used |
| Remaining_Hours | float | Hours remaining |
| Rollover_Hours | float | Rollover from previous |

#### Mavenlink_Time_Entries
Time entries for VIP group (similar structure).

#### vw_Client_Hours_Dashboard
View combining client data with current month tracking for dashboard display.

---

### Leads_Tracking Database

**Tables (6 total):**

#### Dayforce_prospects
Dayforce referral leads.
| Column | Type | Description |
|--------|------|-------------|
| Entry_id | int | PK auto_increment |
| Dayforce_rep | varchar(200) | Referring rep |
| Prospect_name | varchar(200) | Prospect company |
| Service_interest | varchar(200) | Service of interest |
| Status | enum | Customer Meeting/Proposal/Accepted/Pending/Rejected |

#### Project_pipeline
Sales pipeline tracking.
| Column | Type | Description |
|--------|------|-------------|
| id | int | PK |
| Customer | varchar(255) | Customer name |
| Pipeline_status | enum | started/qualified/Commercial Offer/SOW/Won/Canceled/Deferred/Lost |
| Decision_timeline_start | date | Expected decision start |
| Decision_timeline_end | date | Expected decision end |

#### Upsells / Upsell_leads
Upsell opportunity tracking with Lead/Demo/Cosell flags.

#### Saved_accounts
Customer success stories with satisfaction scores.

---

### Optimization_DB Database

**Tables (4 total):**

- All_tickets (same structure as VIP_Tracking)
- Clients_Table (project-based with phase hours)
- Hours_History
- Mavenlink_Task_Hierarchy (hierarchical task structure)

---

## Batch Files

### Startup Batch Files (PM2)
| File | Project | Description |
|------|---------|-------------|
| `Capacity_plan_startup.bat` | Capacity_plan | Starts PM2 with ecosystem.config.js |
| `Lead_db_startup.bat` | Lead_tracking | Starts lead tracking webapp |
| `Opportunity_Matrix_startup.bat` | Opportunity_Matrix_App | Starts opportunity matrix |
| `start-webapp.bat` | OTD_Project_creator | Starts OTD project creator |
| `start-webapp.bat` | Early_warning_system | Starts early warning webapp |
| `Enforce_Hub_startup.bat` | Enforce_Hub | Starts enforce hub |
| `Enforce_Analytics_DB_startup.bat` | Enforce_Analytics_DB | Starts analytics dashboard |
| `Project_Organization_startup.bat` | Project_Organization_DB | Starts project org dashboard |
| `Sponsor_meetings_startup.bat` | Sponsor_meetings_DB | Starts sponsor meetings |
| `run.bat` | client_hours_dashboard | Starts VIP dashboard (2 instances) |

### Data Sync Batch Files
| File | Location | Schedule | Description |
|------|----------|----------|-------------|
| `Enforce_analytics.bat` | Enforce_Analytics | 6AM, 12:30PM, 4:30PM, 8:30PM | Main 14-step daily sync |
| `Enforce_analytics_monthly.bat` | Enforce_Analytics | 1st of month 2AM | Monthly full reconciliation |
| `run_daily_correction_check.bat` | Enforce_Analytics | 9PM | 90-day time entry corrections |
| `run_scripts_15_days.bat` | VIP_Dashboard_SQL_ML | Every 30 min 7:30AM-4:30PM | VIP data sync |
| `Update_Cache.bat` | VIP_Dashboard_SQL_ML | Sat 8:02PM | Force refresh all caches |
| `sync_clients_daily.bat` | VIP_Dashboard_SQL_ML | 11:15PM | Daily client table sync |
| `freshdesk_automation.bat` | TAM_Dashboard | Every 4.5 hrs | TAM Freshdesk export |

### Freshdesk Automation
| File | Schedule | Description |
|------|----------|-------------|
| `etc_setter.bat` | 9:30 AM | Update ETC dates on tickets |
| `Hours_billed_morning.bat` | 6:30 AM | Morning hours sync |
| `Hours_billed_midday.bat` | 1:00 PM | Midday hours sync |
| `Hours_billed_afternoon.bat` | 5:00 PM | Afternoon hours sync |
| `run tags script.bat` | 12:15 PM | Update Freshdesk tags |

### Slack Bot Batch Files
| File | Schedule | Description |
|------|----------|-------------|
| `run-slack-bot.bat` | 1:00 PM | Early warning Slack alerts |
| `Slackbot.bat` | Hourly from 9:20 AM | VIP hours monitoring |
| `run-data-fetch.bat` | Multiple times daily | Fetch workspace data |

### Utility Batch Files
| File | Description |
|------|-------------|
| `pm2_health_check.bat` | Verifies all PM2 apps are running, starts missing ones |
| `Stop_Stuck_Tasks.bat` | Stops stuck scheduled tasks |
| `Check_System_Status.bat` | System health check |

---

## Scheduled Tasks

All tasks run under the `YOUR_USERNAME` user account in the `\Dashboard Tasks\` folder.

### PM2 Startup Tasks (Weekly, 8:00 AM with 4-hour repeat)
| Task | Batch File | Status |
|------|------------|--------|
| Capacity_plan_startup | Capacity_plan_startup.bat | Ready |
| Lead_Tracking_Dashboard_startup | Lead_db_startup.bat | Ready |
| Opportunity_Matrix_startup | Opportunity_Matrix_startup.bat | Ready |
| OTD_Project_creator_startup | start-webapp.bat | Ready |
| Early_Warning_System_startup | start-webapp.bat | Ready |
| Enforce_Analytics_DB_startup | Enforce_Analytics_DB_startup.bat | Ready |
| Enforce_Hub_Task | Enforce_Hub_startup.bat | Ready |
| Project_Organization startup | Project_Organization_startup.bat | Ready |
| Sponsor_meetings_DB_startup | Sponsor_meetings_startup.bat | Ready |
| Start VIP Dashboard | run.bat | Ready |

### Data Sync Tasks
| Task | Schedule | Batch File |
|------|----------|------------|
| Enforce Analytics - Morning Sync | 6:00 AM (weekdays) | Enforce_analytics.bat |
| Enforce Analytics - Midday Sync | 12:30 PM (weekdays) | Enforce_analytics.bat |
| Enforce Analytics - Afternoon Sync | 4:30 PM (weekdays) | Enforce_analytics.bat |
| Enforce Analytics - End of Day Cleanup | 8:30 PM (weekdays) | Enforce_analytics.bat |
| Enforce Analytics - Daily Correction Check | 9:00 PM (weekdays) | run_daily_correction_check.bat |
| Enforce Analytics Monthly Maintenance | 1st of month 2:00 AM | Enforce_analytics_monthly.bat |
| Sql database update script | Every 30 min 7:30AM-4:30PM | run_scripts_15_days.bat |
| Update Cache | Saturday 8:02 PM | Update_Cache.bat |
| Update Clients Table | Daily 11:15 PM | sync_clients_daily.bat |
| PBI VIP Dashboard | Every 4.5 hrs | freshdesk_automation.bat |

### Freshdesk/Automation Tasks
| Task | Schedule | Batch File |
|------|----------|------------|
| Set_ETCs | Daily 9:30 AM | etc_setter.bat |
| Hours_billed - Morning Sync | 6:30 AM (weekdays) | Hours_billed_morning.bat |
| Hours_billed - Midday Sync | 1:00 PM (weekdays) | Hours_billed_midday.bat |
| Hours_billed - Afternoon Sync | 5:00 PM (weekdays) | Hours_billed_afternoon.bat |
| Freshdesk Tags Script | Daily 12:15 PM | run tags script.bat |

### Slack Bot Tasks
| Task | Schedule | Batch File |
|------|----------|------------|
| Slack Bot | Hourly from 9:20 AM | Slackbot.bat |
| Send_early_warning | Daily 1:00 PM | run-slack-bot.bat |
| Early_warning_data | 9AM, 10AM, 1PM, 3PM, 5PM, 6PM | run-data-fetch.bat |

### Common Task Scheduler Error Codes
| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | General error (script failed) |
| 267009 (0x41301) | Task is currently running |
| 267014 (0x41302) | Task queued |
| 2147946720 (0x800710e0) | Operator refused request |

---

## PM2 Process Management

### Current PM2 Processes
```
pm2 list
```

| Name | Port | Instances | Mode |
|------|------|-----------|------|
| capacity-plan-dashboard | 5008 | 1 | fork |
| lead-tracking-webapp | 5004 | 1 | fork |
| opportunity-matrix-app | 5009 | 1 | fork |
| OTD_Project_creator | 5010 | 1 | fork |
| project-organization-db | 5006 | 1 | fork |
| sponsor-meetings-db | 5002 | 1 | fork |
| early-warning-system | 5003 | 1 | fork |
| enforce-hub | 5007 | 1 | fork |
| quarterly-performance-dashboard | 5005 | 1 | fork |
| client-hours-dashboard | 5000 | 2 | cluster |

### Common PM2 Commands
```bash
# List all processes
pm2 list

# Restart all
pm2 restart all

# Save current process list
pm2 save

# Resurrect saved processes
pm2 resurrect

# View logs
pm2 logs [app-name]

# Monitor
pm2 monit
```

### PM2 Health Check
Run `pm2_health_check.bat` from `c:\Users\YOUR_USERNAME\Desktop\Dashboard Tasks\` to:
1. Attempt to resurrect saved processes
2. Check each critical app
3. Start any missing apps
4. Save the process list

---

## Common Database Credentials

**All projects use the same MySQL credentials:**

```
Host: YOUR_DB_HOST
User: YOUR_DB_USER
Password: YOUR_DB_PASSWORD
Port: 3306
```

**Databases by project:**
| Project | Database |
|---------|----------|
| Capacity_plan | Enforce_Analytics |
| Project_Organization_DB | Enforce_Analytics |
| Sponsor_meetings_DB | Enforce_Analytics |
| Early_warning_system | Enforce_Analytics |
| Enforce_Analytics_DB | Enforce_Analytics |
| Enforce_Analytics (Python) | Enforce_Analytics |
| Lead_tracking | Leads_Tracking |
| client_hours_dashboard | VIP_Tracking |
| VIP_Dashboard_SQL_ML | VIP_Tracking |
| slackbot | VIP_Tracking |
| OPT Dashboard | Optimization_DB |

---

## Quick Reference

### Start All Dashboards
```bash
pm2 resurrect
# or run pm2_health_check.bat
```

### Add New Consultant to Utilization Dashboard
1. Check if consultant is in `Consultant_Activity` table
2. If excluded, edit `Enforce_analytics_consultant_activity.py` and remove from `EXCLUDED_CONSULTANTS`
3. Run: `python Enforce_analytics_consultant_activity.py --force-refresh`

### Check Task Scheduler Status
```powershell
schtasks /query /tn "\Dashboard Tasks\TaskName" /fo LIST /v
```

### Stop Stuck Task
```powershell
schtasks /end /tn "\Dashboard Tasks\TaskName"
```

### View PM2 Logs
```bash
pm2 logs quarterly-performance-dashboard --lines 100
```

---

## File Locations Summary

| Type | Path |
|------|------|
| All Projects | `c:\Users\YOUR_USERNAME\Desktop\` |
| PM2 Health Check | `c:\Users\YOUR_USERNAME\Desktop\Dashboard Tasks\pm2_health_check.bat` |
| Enforce Analytics Scripts | `c:\Users\YOUR_USERNAME\Desktop\Enforce_Analytics\` |
| Freshdesk Scripts | `c:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts\` |
| VIP Data Scripts | `c:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML\` |

---

*This documentation is intended to provide full context for making changes to any dashboard project. Keep this file updated when adding new projects or modifying existing configurations.*
