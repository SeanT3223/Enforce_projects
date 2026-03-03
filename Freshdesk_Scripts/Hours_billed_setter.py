#!/usr/bin/env python3
"""
Enhanced Freshdesk Hours Billed Setter with Detailed Logging and Error Analysis

IMPROVEMENTS:
- Detailed logging of all API requests and responses
- Better error analysis for 400 errors
- Optimized rate limiting for 59-minute window
- Field validation and format checking
- Enhanced progress tracking
- FIXED: Permanent failure caching to avoid infinite retries
- FIXED: Intelligent rate limiting - only pauses after reaching API call threshold

Usage:
    # Test mode with detailed logging
    python Hours_billed_setter.py --test 12345
    
    # Update all with optimized timing
    python Hours_billed_setter.py --update-all
    
    # Debug mode for troubleshooting 400 errors
    python Hours_billed_setter.py --test 12345 --debug
    
    # Show permanently failed tickets
    python Hours_billed_setter.py --show-failures
    
    # Clear permanent failures to retry them
    python Hours_billed_setter.py --clear-permanent-failures
"""

import requests
import mysql.connector
import argparse
import time
import os
import json
from datetime import datetime, timedelta
import traceback

# Configuration
LOG_FILE = 'logs/Hours_billed_setter.log'
CACHE_FILE = 'cache/hours_cache.json'
DEBUG_LOG_FILE = 'logs/debug_requests.log'
DATABASE_NAME = 'Enforce_Analytics'
TICKETS_TABLE = 'All_tickets'
ACTUAL_HOURS_FIELD = 'Actual_hours'

# FRESHDESK FIELD CONFIGURATION
ACTUAL_HOURS_FRESHDESK_FIELD = 'cf_actual_hours_billed'

# OPTIMIZED RATE LIMITING FOR 59-MINUTE WINDOW
# Calculations: 59 minutes = 3540 seconds
# Conservative estimate: 1000 tickets max, 2 second delay = 2000 seconds
# Plus strategic pauses only when needed
REQUEST_DELAY = 2.0              # Seconds between individual requests
BATCH_SIZE = 50                  # Tickets per batch (increased)
BATCH_PAUSE = 180                # Seconds to pause when API call threshold reached
API_CALL_THRESHOLD = 20          # Number of API calls before pausing (adjustable based on rate limits)
MAX_RETRIES = 3                  # Reduced for time efficiency
API_TIMEOUT = 30                 # Request timeout

# Database connection settings
DB_HOST = 'YOUR_DB_HOST'
DB_USER = 'YOUR_DB_USER'
DB_PASSWORD = 'YOUR_DB_PASSWORD'

# Freshdesk credentials
FRESHDESK_DOMAIN = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
FRESHDESK_API_KEY = "YOUR_FRESHDESK_API_KEY"

# Global debug flag
DEBUG_MODE = False

def is_permanent_failure(error_message):
    """
    Determine if an error is permanent (should be cached) or temporary (should be retried)
    """
    permanent_indicators = [
        'missing_field',           # Required fields that don't exist
        'invalid_value',           # Dropdown values that don't match current options
        'datatype_mismatch',       # Type mismatches (null where integer expected)
        'Validation failed',       # General validation failures
        'NOT_FOUND',              # Ticket doesn't exist in Freshdesk
        'AUTH_ERROR'              # Authentication issues
    ]
    
    # Check if any permanent failure indicators are in the error message
    for indicator in permanent_indicators:
        if indicator in error_message:
            return True
    
    return False

class HoursCache:
    """Manages caching of ticket hours to avoid unnecessary API calls"""
    
    def __init__(self, cache_file=CACHE_FILE):
        self.cache_file = cache_file
        self.cache_data = {}
        self.cache_stats = {
            'hits': 0,
            'misses': 0,
            'updates': 0,
            'new_tickets': 0,
            'permanent_failures': 0,      # NEW: Track permanent failures
            'permanent_failure_skips': 0  # NEW: Track skipped permanent failures
        }
        self.load_cache()
    
    def load_cache(self):
        """Load cache from file"""
        try:
            if os.path.exists(self.cache_file):
                with open(self.cache_file, 'r') as f:
                    data = json.load(f)
                    self.cache_data = data.get('tickets', {})
                    cache_info = data.get('info', {})
                    log_message(f"✅ Loaded cache with {len(self.cache_data)} tickets")
                    log_message(f"📅 Cache last updated: {cache_info.get('last_updated', 'Unknown')}")
                    
                    # Count permanent failures in cache
                    permanent_failures = sum(1 for ticket in self.cache_data.values() 
                                           if ticket.get('permanent_failure', False))
                    if permanent_failures > 0:
                        log_message(f"💀 Cache contains {permanent_failures} permanently failed tickets (will be skipped)")
            else:
                log_message("🆕 No existing cache found, starting fresh")
                self.cache_data = {}
        except Exception as e:
            log_message(f"❌ Error loading cache: {e}")
            log_message("🆕 Starting with empty cache")
            self.cache_data = {}
    
    def save_cache(self):
        """Save cache to file"""
        try:
            os.makedirs(os.path.dirname(self.cache_file), exist_ok=True)
            
            cache_structure = {
                'info': {
                    'last_updated': datetime.now().isoformat(),
                    'total_tickets': len(self.cache_data),
                    'script_version': '3.3_threshold_based_rate_limiting'
                },
                'tickets': self.cache_data
            }
            
            with open(self.cache_file, 'w') as f:
                json.dump(cache_structure, f, indent=2)
            log_message(f"💾 Cache saved with {len(self.cache_data)} tickets")
        except Exception as e:
            log_message(f"❌ Error saving cache: {e}")
    
    def needs_update(self, ticket_id, current_hours):
        """Check if ticket needs updating based on cache"""
        ticket_id_str = str(ticket_id)
        
        if ticket_id_str not in self.cache_data:
            self.cache_stats['new_tickets'] += 1
            log_message(f"🆕 Ticket {ticket_id}: NEW TICKET (not in cache)", print_to_console=False)
            return True, "new_ticket"
        
        cached_entry = self.cache_data[ticket_id_str]
        
        # NEW: Check if this ticket has a permanent failure
        if cached_entry.get('permanent_failure', False):
            self.cache_stats['permanent_failure_skips'] += 1
            failure_reason = cached_entry.get('failure_reason', 'unknown')
            log_message(f"💀 Ticket {ticket_id}: PERMANENT FAILURE (skipping) - {failure_reason}", print_to_console=False)
            return False, f"permanent_failure:{failure_reason}"
        
        cached_hours = cached_entry.get('actual_hours')
        
        # Compare hours (handle floating point precision)
        if abs(float(current_hours) - float(cached_hours)) > 0.01:
            self.cache_stats['misses'] += 1
            log_message(f"🔄 Ticket {ticket_id}: HOURS CHANGED {cached_hours} -> {current_hours}", print_to_console=False)
            return True, f"hours_changed:{cached_hours}->{current_hours}"
        else:
            self.cache_stats['hits'] += 1
            log_message(f"✅ Ticket {ticket_id}: CACHE HIT (hours unchanged: {current_hours})", print_to_console=False)
            return False, f"unchanged:{current_hours}"
    
    def update_cache(self, ticket_id, actual_hours, success=True):
        """Update cache entry for a successful ticket update"""
        ticket_id_str = str(ticket_id)
        
        self.cache_data[ticket_id_str] = {
            'actual_hours': float(actual_hours),
            'last_updated': datetime.now().isoformat(),
            'last_sync_success': success,
            'sync_count': self.cache_data.get(ticket_id_str, {}).get('sync_count', 0) + 1,
            'permanent_failure': False,  # Clear any previous failure status
            'failure_reason': None
        }
        
        if success:
            self.cache_stats['updates'] += 1
    
    def update_cache_failure(self, ticket_id, actual_hours, failure_reason):
        """NEW: Cache a permanent failure to avoid retrying"""
        ticket_id_str = str(ticket_id)
        
        self.cache_data[ticket_id_str] = {
            'actual_hours': float(actual_hours),
            'last_updated': datetime.now().isoformat(),
            'last_sync_success': False,
            'sync_count': self.cache_data.get(ticket_id_str, {}).get('sync_count', 0) + 1,
            'permanent_failure': True,  # Mark as permanent failure
            'failure_reason': failure_reason[:200],  # Store reason (truncated)
            'failure_cached_date': datetime.now().isoformat()
        }
        
        self.cache_stats['permanent_failures'] += 1
    
    def clear_cache(self):
        """Clear all cache data"""
        self.cache_data = {}
        if os.path.exists(self.cache_file):
            os.remove(self.cache_file)
        log_message("🧹 Cache cleared")
    
    def clear_permanent_failures(self):
        """NEW: Clear all permanently failed tickets from cache (force retry)"""
        tickets_to_update = []
        for ticket_id, entry in self.cache_data.items():
            if entry.get('permanent_failure', False):
                tickets_to_update.append(ticket_id)
        
        for ticket_id in tickets_to_update:
            if 'permanent_failure' in self.cache_data[ticket_id]:
                del self.cache_data[ticket_id]['permanent_failure']
            if 'failure_reason' in self.cache_data[ticket_id]:
                del self.cache_data[ticket_id]['failure_reason']
            if 'failure_cached_date' in self.cache_data[ticket_id]:
                del self.cache_data[ticket_id]['failure_cached_date']
        
        log_message(f"🔄 Cleared {len(tickets_to_update)} permanent failures from cache")
        return len(tickets_to_update)
    
    def get_stats(self):
        """Get cache statistics"""
        return {
            **self.cache_stats,
            'total_cached_tickets': len(self.cache_data),
            'cache_file_exists': os.path.exists(self.cache_file)
        }
    
    def cleanup_old_entries(self, days_old=30):
        """Remove cache entries older than specified days"""
        cutoff_date = datetime.now() - timedelta(days=days_old)
        removed_count = 0
        
        tickets_to_remove = []
        for ticket_id, entry in self.cache_data.items():
            try:
                last_updated = datetime.fromisoformat(entry.get('last_updated', ''))
                if last_updated < cutoff_date:
                    tickets_to_remove.append(ticket_id)
                    removed_count += 1
            except:
                # Invalid date format, remove it
                tickets_to_remove.append(ticket_id)
                removed_count += 1
        
        for ticket_id in tickets_to_remove:
            del self.cache_data[ticket_id]
        
        if removed_count > 0:
            log_message(f"🧹 Cleaned up {removed_count} old cache entries")
        
        return removed_count

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"
    
    # Always log to file
    os.makedirs('logs', exist_ok=True)
    try:
        with open(LOG_FILE, 'a', encoding='utf-8') as log_file:
            log_file.write(log_entry + "\n")
    except Exception as e:
        pass  # Ignore file logging errors
    
    # Only print to console if requested and not already printed
    if print_to_console:
        print(message)

def debug_log(message, data=None):
    """Log debug information to separate debug log"""
    if not DEBUG_MODE:
        return
        
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
    log_entry = f"{timestamp} - DEBUG - {message}"
    
    if data:
        log_entry += f"\nDATA: {json.dumps(data, indent=2, default=str)}"
    
    os.makedirs('logs', exist_ok=True)
    with open(DEBUG_LOG_FILE, 'a', encoding='utf-8') as debug_file:
        debug_file.write(log_entry + "\n" + "="*80 + "\n")
    
    print(f"🔧 DEBUG: {message}")

def validate_hours_value(hours):
    """Validate and format hours value"""
    try:
        # Convert to float and validate
        hours_float = float(hours)
        if hours_float < 0:
            return None, "Hours cannot be negative"
        if hours_float > 9999:
            return None, "Hours value too large (max 9999)"
        
        # Return as formatted string (Freshdesk expects string format)
        return f"{hours_float:.2f}", None
    except (ValueError, TypeError):
        return None, f"Invalid hours format: {hours}"

def get_database_connection():
    """Get database connection to Enforce_Analytics"""
    try:
        log_message(f"🔌 Connecting to database '{DATABASE_NAME}' on {DB_HOST}")
        connection = mysql.connector.connect(
            host=DB_HOST,
            database=DATABASE_NAME,
            user=DB_USER,
            password=DB_PASSWORD,
            charset='utf8mb4',
            use_unicode=True,
            autocommit=True,
            connection_timeout=10,
            buffered=True,
            ssl_disabled=False
        )
        log_message(f"✅ Successfully connected to database: {DATABASE_NAME}")
        return connection
    except mysql.connector.Error as e:
        log_message(f"❌ Failed to connect to database '{DATABASE_NAME}': {e}")
        return None

def load_actual_hours_data(ticket_id=None):
    """Load actual hours data from database"""
    actual_hours_data = {}
    
    try:
        connection = get_database_connection()
        if not connection:
            log_message("❌ ERROR: Could not connect to database!")
            return {}
        
        cursor = connection.cursor()
        
        # Determine the ticket ID field name
        cursor.execute(f"DESCRIBE {TICKETS_TABLE}")
        columns = cursor.fetchall()
        column_names = [column[0] for column in columns]
        
        possible_id_fields = ['id', 'ticket_id', 'ID', 'Ticket_ID', 'Ticket_id']
        id_field = None
        for field in possible_id_fields:
            if field in column_names:
                id_field = field
                break
        
        if not id_field:
            log_message(f"❌ ERROR: Could not find ticket ID field in {TICKETS_TABLE}")
            return {}
        
        # Build query
        if ticket_id:
            query = f"SELECT {id_field}, {ACTUAL_HOURS_FIELD} FROM {TICKETS_TABLE} WHERE {id_field} = %s"
            cursor.execute(query, (ticket_id,))
            log_message(f"🔍 Loading actual hours for ticket {ticket_id}")
        else:
            query = f"SELECT {id_field}, {ACTUAL_HOURS_FIELD} FROM {TICKETS_TABLE} WHERE {ACTUAL_HOURS_FIELD} IS NOT NULL AND {ACTUAL_HOURS_FIELD} > 0"
            cursor.execute(query)
            log_message(f"🔍 Loading actual hours for all tickets with hours > 0")
        
        rows = cursor.fetchall()
        log_message(f"📊 Query returned {len(rows)} rows")
        
        for row in rows:
            ticket_id_from_db = row[0]
            hours = float(row[1]) if row[1] else 0.0
            if hours > 0:
                actual_hours_data[str(ticket_id_from_db)] = hours
        
        cursor.close()
        connection.close()
        
        log_message(f"✅ Loaded actual hours data for {len(actual_hours_data)} tickets")
        return actual_hours_data
        
    except Exception as e:
        log_message(f"❌ Error loading actual hours: {e}")
        return {}

def make_freshdesk_request(ticket_id, actual_hours):
    """Make the actual Freshdesk API request with detailed logging"""
    
    # Validate hours format
    hours_value, error = validate_hours_value(actual_hours)
    if error:
        return False, f"VALIDATION_ERROR: {error}"
    
    # Prepare request data
    custom_fields = {ACTUAL_HOURS_FRESHDESK_FIELD: hours_value}
    update_data = {"custom_fields": custom_fields}
    url = f"https://{FRESHDESK_DOMAIN}/api/v2/tickets/{ticket_id}"
    
    # Log request details
    debug_log(f"Preparing API request for ticket {ticket_id}", {
        'url': url,
        'method': 'PUT',
        'payload': update_data,
        'headers': {'Content-Type': 'application/json'},
        'auth_user': FRESHDESK_API_KEY
    })
    
    log_message(f"🚀 Ticket {ticket_id}: Making API call to update hours to {hours_value} (string format)")
    
    for attempt in range(MAX_RETRIES):
        try:
            start_time = time.time()
            
            response = requests.put(
                url,
                json=update_data,
                auth=(FRESHDESK_API_KEY, 'X'),
                headers={'Content-Type': 'application/json'},
                timeout=API_TIMEOUT
            )
            
            request_duration = time.time() - start_time
            
            # Log response details
            debug_log(f"API Response for ticket {ticket_id} (attempt {attempt + 1})", {
                'status_code': response.status_code,
                'duration_seconds': round(request_duration, 2),
                'response_headers': dict(response.headers),
                'response_text': response.text[:1000] if response.text else None
            })
            
            if response.status_code == 200:
                log_message(f"✅ Successfully updated ticket {ticket_id} with {hours_value} hours ({request_duration:.2f}s)")
                return True, f"UPDATED|Set hours to: {hours_value} (string format)"
                
            elif response.status_code == 404:
                log_message(f"❌ Ticket {ticket_id} not found in Freshdesk")
                return False, f"NOT_FOUND|Ticket {ticket_id} not found in Freshdesk"
                
            elif response.status_code == 400:
                # Detailed 400 error analysis
                try:
                    error_data = response.json()
                    error_msg = f"BAD_REQUEST|{error_data}"
                except:
                    error_msg = f"BAD_REQUEST|{response.text}"
                
                log_message(f"❌ 400 Bad Request for ticket {ticket_id}: {error_msg}")
                debug_log(f"400 Error Analysis for ticket {ticket_id}", {
                    'field_name': ACTUAL_HOURS_FRESHDESK_FIELD,
                    'field_value': hours_value,
                    'field_type': type(hours_value).__name__,
                    'original_hours': actual_hours,
                    'request_payload': update_data,
                    'response_text': response.text,
                    'note': 'Hours value should be sent as string to Freshdesk'
                })
                return False, error_msg
                
            elif response.status_code == 429:
                # Rate limited - exponential backoff
                wait_time = min(300, (2 ** attempt) * 30)  # Max 5 minutes
                log_message(f"⏳ Rate limited! Waiting {wait_time} seconds (attempt {attempt + 1})")
                time.sleep(wait_time)
                continue
                
            elif response.status_code == 401:
                log_message(f"❌ Authentication failed for ticket {ticket_id}")
                return False, f"AUTH_ERROR|Authentication failed"
                
            else:
                error_msg = f"HTTP_{response.status_code}|{response.text[:200]}"
                log_message(f"❌ Unexpected error for ticket {ticket_id}: Status {response.status_code}")
                debug_log(f"Unexpected HTTP error for ticket {ticket_id}", {
                    'status_code': response.status_code,
                    'response_text': response.text,
                    'request_payload': update_data
                })
                return False, error_msg
                
        except requests.exceptions.Timeout:
            log_message(f"⏰ Request timeout for ticket {ticket_id} (attempt {attempt + 1})")
            if attempt < MAX_RETRIES - 1:
                time.sleep(10)
                continue
            return False, f"TIMEOUT|Request timeout after {MAX_RETRIES} attempts"
            
        except requests.exceptions.ConnectionError as e:
            log_message(f"🔌 Connection error for ticket {ticket_id}: {e}")
            if attempt < MAX_RETRIES - 1:
                time.sleep(10)
                continue
            return False, f"CONNECTION_ERROR|{str(e)[:100]}"
            
        except requests.exceptions.RequestException as e:
            log_message(f"❌ Request error for ticket {ticket_id}: {e}")
            if attempt < MAX_RETRIES - 1:
                time.sleep(10)
                continue
            return False, f"REQUEST_ERROR|{str(e)[:100]}"
    
    return False, f"MAX_RETRIES_EXCEEDED|Failed after {MAX_RETRIES} attempts"

def update_ticket_actual_hours_cached(ticket_id, actual_hours, hours_cache, update_ticket=False, force_update=False):
    """
    Update ticket with caching logic and enhanced logging
    FIXED: Now caches permanent failures to avoid infinite retries
    """
    try:
        # Log ticket processing start
        log_message(f"📋 Processing ticket {ticket_id} with {actual_hours} hours")
        
        # Check cache first (unless forcing update)
        if not force_update:
            needs_update, reason = hours_cache.needs_update(ticket_id, actual_hours)
            if not needs_update:
                log_message(f"⚡ Ticket {ticket_id}: Using cached result (no API call needed)")
                return True, f"CACHED|Hours unchanged: {actual_hours} (reason: {reason})"
        
        # If not updating, just report what would be done
        if not update_ticket:
            log_message(f"🔮 Ticket {ticket_id}: Would set hours to {actual_hours} (test mode)")
            return True, f"WOULD_UPDATE|Would set hours to: {actual_hours}"
        
        # Need to update - make API call
        log_message(f"🔄 Ticket {ticket_id}: Cache miss or force update - making API call")
        success, message = make_freshdesk_request(ticket_id, actual_hours)
        
        # FIXED CACHING LOGIC: Cache both successes AND permanent failures
        if success:
            hours_cache.update_cache(ticket_id, actual_hours, success=True)
            log_message(f"✅ Ticket {ticket_id}: Successfully updated and cached")
        else:
            # Check if this is a permanent failure
            if is_permanent_failure(message):
                # Cache permanent failures with special marker
                hours_cache.update_cache_failure(ticket_id, actual_hours, message)
                log_message(f"💀 Ticket {ticket_id}: PERMANENT FAILURE cached - will not retry: {message}")
            else:
                # Don't cache temporary failures (network issues, rate limits, etc.)
                log_message(f"❌ Ticket {ticket_id}: Temporary failure - will retry next run: {message}")
        
        return success, message
            
    except Exception as e:
        error_msg = f"EXCEPTION|Error updating ticket {ticket_id}: {str(e)}"
        log_message(f"❌ {error_msg}")
        debug_log(f"Exception in update_ticket_actual_hours_cached", {
            'ticket_id': ticket_id,
            'actual_hours': actual_hours,
            'exception': str(e),
            'traceback': traceback.format_exc()
        })
        return False, error_msg

def calculate_timing_estimate(total_tickets):
    """Calculate estimated timing for all tickets"""
    # Conservative estimates
    api_calls_per_ticket = 1  # Assume worst case (no cache hits)
    time_per_api_call = REQUEST_DELAY + 0.5  # Request delay + processing time
    
    # Calculate batch timing
    batches = (total_tickets + BATCH_SIZE - 1) // BATCH_SIZE
    batch_time = BATCH_SIZE * time_per_api_call
    total_batch_pauses = (batches - 1) * BATCH_PAUSE if batches > 1 else 0
    
    total_time = (batches * batch_time) + total_batch_pauses
    
    log_message(f"⏱️  Timing estimate for {total_tickets} tickets:")
    log_message(f"   - Estimated batches: {batches}")
    log_message(f"   - Time per batch: {batch_time:.1f} seconds")
    log_message(f"   - Total batch pauses: {total_batch_pauses} seconds")
    log_message(f"   - Total estimated time: {total_time:.1f} seconds ({total_time/60:.1f} minutes)")
    
    if total_time > 3540:  # 59 minutes
        log_message(f"⚠️  WARNING: Estimated time exceeds 59 minutes!")
        log_message(f"   - Consider reducing batch size or increasing delays")
    
    return total_time

def process_tickets_with_caching(actual_hours_data, hours_cache, enable_updates=True, force_refresh=False):
    """Process tickets with intelligent caching and detailed progress tracking"""
    
    # Initialize counters
    processed = 0
    api_calls_made = 0
    api_calls_saved = 0
    updated = 0
    errors = 0
    not_found = 0
    total_tickets = len(actual_hours_data)
    
    # NEW: Track cumulative API calls for intelligent pausing
    api_calls_since_last_pause = 0
    total_pauses = 0
    
    # Calculate timing estimate
    estimated_time = calculate_timing_estimate(total_tickets)
    start_time = time.time()
    
    # Process in batches
    tickets = list(actual_hours_data.items())
    total_batches = (len(tickets) + BATCH_SIZE - 1) // BATCH_SIZE
    
    log_message(f"🚀 Starting batch processing: {total_batches} batches of up to {BATCH_SIZE} tickets each")
    log_message(f"📊 Rate limiting: Will pause for {BATCH_PAUSE}s after every {API_CALL_THRESHOLD} API calls")
    
    for batch_num in range(0, len(tickets), BATCH_SIZE):
        batch = tickets[batch_num:batch_num + BATCH_SIZE]
        current_batch = (batch_num // BATCH_SIZE) + 1
        batch_start_time = time.time()
        
        log_message(f"" + "="*60)
        log_message(f"📦 BATCH {current_batch}/{total_batches}: Processing {len(batch)} tickets")
        log_message(f"📊 API calls since last pause: {api_calls_since_last_pause}/{API_CALL_THRESHOLD}")
        log_message(f"" + "="*60)
        
        batch_processed = 0
        batch_api_calls = 0
        batch_errors = 0
        
        for ticket_id_str, hours in batch:
            processed += 1
            batch_processed += 1
            
            # Log individual ticket processing
            log_message(f"🎫 [{processed}/{total_tickets}] Processing ticket {ticket_id_str} ({hours} hours)")
            
            success, message = update_ticket_actual_hours_cached(
                ticket_id_str, hours, hours_cache, 
                update_ticket=enable_updates, 
                force_update=force_refresh
            )
            
            # Track if an API call was made
            api_call_made = False
            if not message.startswith("CACHED"):
                api_call_made = True
                api_calls_made += 1
                batch_api_calls += 1
                api_calls_since_last_pause += 1
            
            # Track statistics
            if "CACHED|" in message:
                api_calls_saved += 1
            elif "UPDATED|" in message or "WOULD_UPDATE|" in message:
                updated += 1
            elif "NOT_FOUND|" in message:
                not_found += 1
            else:
                errors += 1
                batch_errors += 1
            
            # Log result
            status_emoji = "✅" if success else "❌"
            log_message(f"{status_emoji} Ticket {ticket_id_str}: {message}")
            
            # Rate limiting delay (only if we made an API call)
            if api_call_made and processed < total_tickets:
                log_message(f"⏳ Rate limit delay: {REQUEST_DELAY} seconds")
                time.sleep(REQUEST_DELAY)
                
                # Check if we need to pause due to API call threshold
                if api_calls_since_last_pause >= API_CALL_THRESHOLD and processed < total_tickets:
                    total_pauses += 1
                    log_message(f"🛑 API CALL THRESHOLD REACHED: {api_calls_since_last_pause} calls made")
                    log_message(f"⏸️  Pausing {BATCH_PAUSE} seconds for rate limiting (pause #{total_pauses})...")
                    time.sleep(BATCH_PAUSE)
                    api_calls_since_last_pause = 0  # Reset counter
                    log_message(f"✅ Resuming processing...")
        
        # Batch completion summary
        batch_duration = time.time() - batch_start_time
        elapsed_total = time.time() - start_time
        
        log_message(f"📊 Batch {current_batch} completed in {batch_duration:.1f} seconds:")
        log_message(f"   - Processed: {batch_processed} tickets")
        log_message(f"   - API calls made: {batch_api_calls}")
        log_message(f"   - API calls since last pause: {api_calls_since_last_pause}")
        log_message(f"   - Errors: {batch_errors}")
        log_message(f"   - Total pauses so far: {total_pauses}")
        log_message(f"   - Total elapsed: {elapsed_total:.1f} seconds ({elapsed_total/60:.1f} minutes)")
        
        # Progress percentage
        progress_pct = (processed / total_tickets) * 100
        log_message(f"📈 Overall progress: {progress_pct:.1f}% ({processed}/{total_tickets})")
        
        # ETA calculation
        if processed > 0:
            avg_time_per_ticket = elapsed_total / processed
            remaining_tickets = total_tickets - processed
            eta_seconds = remaining_tickets * avg_time_per_ticket
            log_message(f"⏰ ETA: {eta_seconds:.1f} seconds ({eta_seconds/60:.1f} minutes)")
    
    return {
        'processed': processed,
        'api_calls_made': api_calls_made,
        'api_calls_saved': api_calls_saved,
        'updated': updated,
        'errors': errors,
        'not_found': not_found,
        'total_duration': time.time() - start_time,
        'total_pauses': total_pauses
    }

def main(test_ticket_id=None, update_all=False, enable_updates=True, force_refresh=False, 
         clear_cache=False, cache_stats=False, debug=False, 
         clear_permanent_failures=False, show_failures=False):
    """Main function with enhanced logging and error handling"""
    
    global DEBUG_MODE
    DEBUG_MODE = debug
    
    if DEBUG_MODE:
        debug_log("Debug mode enabled", {
            'freshdesk_domain': FRESHDESK_DOMAIN,
            'freshdesk_field': ACTUAL_HOURS_FRESHDESK_FIELD,
            'database_host': DB_HOST,
            'database_name': DATABASE_NAME,
            'table_name': TICKETS_TABLE,
            'hours_field': ACTUAL_HOURS_FIELD
        })
    
    # Initialize cache
    hours_cache = HoursCache()
    
    # Handle cache operations
    if clear_cache:
        hours_cache.clear_cache()
        print("🧹 Cache cleared successfully!")
        return True
    
    # Handle permanent failure operations
    if clear_permanent_failures:
        cleared_count = hours_cache.clear_permanent_failures()
        hours_cache.save_cache()
        print(f"🔄 Cleared {cleared_count} permanent failures from cache")
        print("These tickets will be attempted again on next run.")
        return True
    
    if show_failures:
        permanent_failures = []
        for ticket_id, entry in hours_cache.cache_data.items():
            if entry.get('permanent_failure', False):
                permanent_failures.append({
                    'ticket_id': ticket_id,
                    'hours': entry.get('actual_hours'),
                    'reason': entry.get('failure_reason', 'unknown')[:100],
                    'failed_date': entry.get('failure_cached_date', 'unknown')
                })
        
        if permanent_failures:
            print("=" * 80)
            print(f"💀 PERMANENTLY FAILED TICKETS ({len(permanent_failures)} total)")
            print("=" * 80)
            for failure in permanent_failures[:20]:  # Show first 20
                print(f"Ticket {failure['ticket_id']}: {failure['hours']} hours")
                print(f"  Reason: {failure['reason']}")
                print(f"  Failed: {failure['failed_date']}")
                print()
            
            if len(permanent_failures) > 20:
                print(f"... and {len(permanent_failures) - 20} more")
            
            print("Use --clear-permanent-failures to retry these tickets.")
        else:
            print("✅ No permanently failed tickets in cache")
        return True
    
    if cache_stats:
        stats = hours_cache.get_stats()
        print("=" * 60)
        print("📊 CACHE STATISTICS")
        print("=" * 60)
        print(f"Total cached tickets: {stats['total_cached_tickets']}")
        print(f"Cache file exists: {stats['cache_file_exists']}")
        if stats['cache_file_exists']:
            print(f"Cache hits (no API call needed): {stats['hits']}")
            print(f"Cache misses (API call made): {stats['misses']}")
            print(f"New tickets found: {stats['new_tickets']}")
            print(f"Successful updates: {stats['updates']}")
            print(f"Permanent failures cached: {stats['permanent_failures']}")
            print(f"Permanent failures skipped: {stats['permanent_failure_skips']}")
            
            if stats['hits'] + stats['misses'] > 0:
                hit_rate = stats['hits'] / (stats['hits'] + stats['misses']) * 100
                print(f"Cache hit rate: {hit_rate:.1f}%")
        print("=" * 60)
        return True
    
    # Clean up old cache entries
    hours_cache.cleanup_old_entries()
    
    # Validate arguments
    if not test_ticket_id and not update_all:
        print("❌ ERROR: You must specify either --test TICKET_ID or --update-all")
        return False
    
    # Load data
    if test_ticket_id:
        actual_hours_data = load_actual_hours_data(ticket_id=test_ticket_id)
        if not actual_hours_data:
            print(f"❌ No actual hours data found for ticket {test_ticket_id}")
            return False
        
        log_message("=" * 80)
        log_message(f"🧪 TEST MODE: Processing ticket {test_ticket_id}")
        if force_refresh:
            log_message("🔄 FORCE REFRESH: Ignoring cache")
        if DEBUG_MODE:
            log_message("🔧 DEBUG MODE: Detailed logging enabled")
        log_message("=" * 80)
        
    else:
        actual_hours_data = load_actual_hours_data()
        if not actual_hours_data:
            print("❌ No actual hours data found in database")
            return False
        
        log_message("=" * 80)
        log_message(f"🏭 BATCH MODE: Processing {len(actual_hours_data)} tickets")
        if force_refresh:
            log_message("🔄 FORCE REFRESH: Ignoring cache for all tickets")
        if DEBUG_MODE:
            log_message("🔧 DEBUG MODE: Detailed logging enabled")
        log_message("=" * 80)
    
    # Process tickets
    if test_ticket_id:
        # Single ticket processing
        ticket_id_str = list(actual_hours_data.keys())[0]
        hours = actual_hours_data[ticket_id_str]
        
        success, message = update_ticket_actual_hours_cached(
            ticket_id_str, hours, hours_cache,
            update_ticket=enable_updates,
            force_update=force_refresh
        )
        
        print(f"📋 Result: {message}")
        results = {
            'processed': 1,
            'api_calls_made': 0 if message.startswith("CACHED") else 1,
            'api_calls_saved': 1 if message.startswith("CACHED") else 0,
            'updated': 1 if success else 0,
            'errors': 0 if success else 1,
            'not_found': 0,
            'total_duration': 0,
            'total_pauses': 0
        }
    else:
        # Batch processing
        results = process_tickets_with_caching(
            actual_hours_data, hours_cache, enable_updates, force_refresh
        )
    
    # Save cache
    hours_cache.save_cache()
    
    # Print summary (only once)
    if not cache_stats and not clear_cache and not show_failures and not clear_permanent_failures:
        print("\n" + "=" * 60)
        print("📊 PROCESSING SUMMARY")
        print("=" * 60)
        print(f"Tickets processed: {results['processed']}")
        print(f"API calls made: {results['api_calls_made']}")
        print(f"API calls saved by cache: {results['api_calls_saved']}")
        
        if results['api_calls_made'] + results['api_calls_saved'] > 0:
            savings_pct = results['api_calls_saved'] / (results['api_calls_made'] + results['api_calls_saved']) * 100
            print(f"API call savings: {savings_pct:.1f}%")
        
        print(f"Tickets updated: {results['updated']}")
        print(f"Errors: {results['errors']}")
        print(f"Not found in Freshdesk: {results['not_found']}")
        
        if 'total_pauses' in results:
            print(f"Rate limiting pauses: {results['total_pauses']}")
            if results['total_pauses'] > 0:
                pause_time = results['total_pauses'] * BATCH_PAUSE
                print(f"Time spent pausing: {pause_time} seconds ({pause_time/60:.1f} minutes)")
        
        if 'total_duration' in results and results['total_duration'] > 0:
            duration = results['total_duration']
            print(f"Total duration: {duration:.1f} seconds ({duration/60:.1f} minutes)")
        
        cache_stats_summary = hours_cache.get_stats()
        print(f"\n📊 Cache performance this run:")
        print(f"  Cache hits: {cache_stats_summary['hits']}")
        print(f"  Cache misses: {cache_stats_summary['misses']}")
        print(f"  New tickets: {cache_stats_summary['new_tickets']}")
        print(f"  Permanent failures cached: {cache_stats_summary['permanent_failures']}")
        print(f"  Permanent failures skipped: {cache_stats_summary['permanent_failure_skips']}")
        print("=" * 60)
    
    return True

if __name__ == "__main__":
    # Prevent multiple executions
    import sys
    if len(sys.argv) == 1:
        print("❌ ERROR: No arguments provided. Use --help for usage information.")
        sys.exit(1)
    
    parser = argparse.ArgumentParser(description='Upload actual hours with enhanced logging and error analysis')
    parser.add_argument('--test', type=str, metavar='TICKET_ID',
                       help='Test mode: process only the specified ticket ID')
    parser.add_argument('--update-all', action='store_true',
                       help='Update all tickets that have actual hours in the database')
    parser.add_argument('--no-update', action='store_true',
                       help='Calculation only mode - do NOT update tickets')
    parser.add_argument('--force-refresh', action='store_true',
                       help='Force refresh: ignore cache and update all tickets')
    parser.add_argument('--clear-cache', action='store_true',
                       help='Clear the cache and exit')
    parser.add_argument('--cache-stats', action='store_true',
                       help='Show cache statistics and exit')
    parser.add_argument('--debug', action='store_true',
                       help='Enable debug mode with detailed API logging')
    parser.add_argument('--clear-permanent-failures', action='store_true',
                       help='Clear all permanently failed tickets from cache (force retry them)')
    parser.add_argument('--show-failures', action='store_true',
                       help='Show all permanently failed tickets in cache')
    
    args = parser.parse_args()
    
    # Handle update mode
    enable_updates = not args.no_update
    
    # Validate test ticket ID
    test_ticket_id = None
    if args.test:
        try:
            test_ticket_id = int(args.test)
        except ValueError:
            print("❌ ERROR: --test requires a valid ticket ID number")
            sys.exit(1)
    
    # Initialize directories
    os.makedirs('logs', exist_ok=True)
    os.makedirs('cache', exist_ok=True)
    
    try:
        success = main(
            test_ticket_id=test_ticket_id,
            update_all=args.update_all,
            enable_updates=enable_updates,
            force_refresh=args.force_refresh,
            clear_cache=args.clear_cache,
            cache_stats=args.cache_stats,
            debug=args.debug,
            clear_permanent_failures=args.clear_permanent_failures,
            show_failures=args.show_failures
        )
        
        if success:
            print("✅ Operation completed successfully!")
        else:
            print("❌ Operation completed with errors.")
            sys.exit(1)
            
    except KeyboardInterrupt:
        print("\n⏹️  Process interrupted by user.")
        sys.exit(1)
    except Exception as e:
        print(f"❌ ERROR: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)