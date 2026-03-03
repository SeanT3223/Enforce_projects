# Replace the pyodbc import with mysql.connector
import os
# import pyodbc  # Comment this out
import mysql.connector  # Add this instead
import logging
import json
from slack_sdk import WebClient
from slack_sdk.errors import SlackApiError

# Set up logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    filename='client_hours_monitor.log'
)
logger = logging.getLogger(__name__)

# Database connection parameters
DB_SERVER = 'YOUR_DB_HOST'
DB_NAME = 'VIP_Tracking'
DB_USERNAME = 'YOUR_DB_USER'
DB_PASSWORD = 'YOUR_DB_PASSWORD'  # Consider using environment variables for sensitive data

# Slack configuration
SLACK_TOKEN = 'YOUR_SLACK_BOT_TOKEN' # Replace with your actual Slack bot token
SLACK_CHANNEL = 'vip-support'

# State file to track previously sent notifications
STATE_FILE = 'client_hours_state.json'

def connect_to_database():
    """Establish connection to the MySQL database."""
    try:
        conn = mysql.connector.connect(
            host=DB_SERVER,
            database=DB_NAME,
            user=DB_USERNAME,
            password=DB_PASSWORD,
            buffered=True,
            ssl_disabled=False,
            connection_timeout=60,
            autocommit=False
        )
        
        if conn.is_connected():
            logger.info(f"Connected to MySQL Database: {conn.database}")
            return conn
    except Exception as e:
        logger.error(f"Database connection error: {e}")
        raise

def get_client_hours():
    """Query the database for client hours information."""
    conn = connect_to_database()
    cursor = conn.cursor(dictionary=True)  # This returns results as dictionaries
    
    try:
        query = "SELECT Client_Name, Remaining_Hours FROM vw_Client_Hours_Dashboard"
        cursor.execute(query)
        
        # With dictionary=True, we can directly fetch the results
        client_hours = cursor.fetchall()
        
        return client_hours
    except Exception as e:
        logger.error(f"Database query error: {e}")
        raise
    finally:
        cursor.close()
        conn.close()

def send_slack_message(client_name, message):
    """Send a message to the specified Slack channel."""
    client = WebClient(token=SLACK_TOKEN)
    try:
        response = client.chat_postMessage(
            channel=SLACK_CHANNEL,
            text=message
        )
        logger.info(f"Message sent for client {client_name}: {message}")
        return response
    except SlackApiError as e:
        logger.error(f"Error sending message to Slack: {e}")
        raise

def load_state():
    """Load the previous state from the state file."""
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, 'r') as f:
                return json.load(f)
        except Exception as e:
            logger.error(f"Error loading state file: {e}")
            return {}
    return {}

def save_state(state):
    """Save the current state to the state file."""
    try:
        with open(STATE_FILE, 'w') as f:
            json.dump(state, f)
    except Exception as e:
        logger.error(f"Error saving state file: {e}")

def check_and_notify():
    """Check client hours and send notifications as needed."""
    try:
        # Load previous state
        previous_state = load_state()
        current_state = {}
        
        client_hours = get_client_hours()
        
        for client in client_hours:
            client_name = client['Client_Name']
            remaining_hours = client['Remaining_Hours']
            
            # Store current state
            current_state[client_name] = remaining_hours
            
            # Get previous hours (if any)
            previous_hours = previous_state.get(client_name, None)
            
            # Determine if we need to send notifications
            hours_zero = remaining_hours <= 0
            hours_low = remaining_hours <= 4 and remaining_hours > 0
            
            # Check if we've crossed the threshold since last run
            if hours_zero and (previous_hours is None or previous_hours > 0):
                message = f"<!here> :rotating_light: ATTENTION! {client_name} IS OUT OF HOURS. Please stop all work immediately, unless contacted by a client partner. :rotating_light:"
                send_slack_message(client_name, message)
            
            elif hours_low and (previous_hours is None or previous_hours > 4):
                message = f"<!here> :warning: {client_name} has only {round(current_state[client_name], 2)} hours left! Please contact a client partner before resuming work :warning:"
                send_slack_message(client_name, message)
        
        # Save current state for next run
        save_state(current_state)
                
    except Exception as e:
        logger.error(f"Error in check_and_notify: {e}")
        raise

def main():
    """Main function to execute the script."""
    try:
        logger.info("Starting client hours monitoring")
        check_and_notify()
        logger.info("Client hours monitoring completed successfully")
    except Exception as e:
        logger.error(f"Script execution failed: {e}")

if __name__ == "__main__":
    main()