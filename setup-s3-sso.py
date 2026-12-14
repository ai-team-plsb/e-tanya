#!/usr/bin/env python3
"""
Setup S3 bucket with SSO credentials from ~/.aws/credentials
"""
import boto3
import json
from pathlib import Path

# Try to read SSO credentials from ~/.aws/credentials
credentials_file = Path.home() / '.aws' / 'credentials'
config_file = Path.home() / '.aws' / 'config'

print("Looking for AWS credentials...")
print(f"Credentials file: {credentials_file}")
print(f"Config file: {config_file}")

# Check if files exist
if credentials_file.exists():
    print("✓ Found ~/.aws/credentials")
else:
    print("✗ ~/.aws/credentials not found")
    
if config_file.exists():
    print("✓ Found ~/.aws/config")
else:
    print("✗ ~/.aws/config not found")

# Try using parlimen profile with SSO
try:
    session = boto3.Session(profile_name='parlimen', region_name='ap-southeast-2')
    print(f"✓ Session created")
    print(f"  Region: {session.region_name}")
    print(f"  Profile: {session.profile_name}")
    
    # Get credentials to verify SSO worked
    creds = session.get_credentials()
    if creds:
        print(f"✓ Found credentials (access_key: {creds.access_key[:10]}...)")
    else:
        print("✗ No credentials found in session")
        
except Exception as e:
    print(f"✗ Error creating session: {e}")
    exit(1)

# Initialize S3 client with session credentials
try:
    s3 = session.client('s3', region_name='ap-southeast-2')
    print("✓ S3 client initialized")
except Exception as e:
    print(f"✗ Error initializing S3 client: {e}")
    exit(1)

BUCKET_NAME = 'etanya-questions-prod'

# Step 1: Create or verify bucket
print(f"\nChecking bucket '{BUCKET_NAME}'...")
try:
    s3.head_bucket(Bucket=BUCKET_NAME)
    print(f"✓ Bucket '{BUCKET_NAME}' already exists")
except s3.exceptions.NoSuchBucket:
    print(f"Creating bucket '{BUCKET_NAME}'...")
    try:
        s3.create_bucket(
            Bucket=BUCKET_NAME,
            CreateBucketConfiguration={'LocationConstraint': 'ap-southeast-2'}
        )
        print(f"✓ Bucket created successfully")
    except Exception as e:
        print(f"✗ Failed to create bucket: {e}")
        exit(1)
except Exception as e:
    # 404 means bucket doesn't exist
    if '404' in str(e) or 'Not Found' in str(e):
        print(f"Creating bucket '{BUCKET_NAME}'...")
        try:
            s3.create_bucket(
                Bucket=BUCKET_NAME,
                CreateBucketConfiguration={'LocationConstraint': 'ap-southeast-2'}
            )
            print(f"✓ Bucket created successfully")
        except Exception as create_err:
            print(f"✗ Failed to create bucket: {create_err}")
            exit(1)
    else:
        print(f"✗ Error checking bucket: {e}")
        exit(1)

# Step 2: Upload initial questions.json
print(f"\nUploading questions.json...")
initial_questions = [
    {
        "id": "q001",
        "mpId": "mp001",
        "mpName": "YB Dato' Ahmad Bin Khalil",
        "mpEmail": "demo1@parlimen.gov.my",
        "question": "Berapa peruntukan untuk sektor pendidikan tahun depan?",
        "type": "lisan",
        "timestamp": "2024-01-15T10:30:00Z"
    },
    {
        "id": "q002",
        "mpId": "mp002",
        "mpName": "YB Datin Seri Nurul Izzah",
        "mpEmail": "demo2@parlimen.gov.my",
        "question": "Bagaimana kerajaan akan menangani krisis alam sekitar?",
        "type": "bertulis",
        "timestamp": "2024-01-16T14:00:00Z"
    },
    {
        "id": "q003",
        "mpId": "mp003",
        "mpName": "YB Mohd Nasir Bin Abdullah",
        "mpEmail": "demo3@parlimen.gov.my",
        "question": "Berapakah dana untuk infrastruktur di Kawasan Shah Alam?",
        "type": "lisan",
        "timestamp": "2024-01-17T09:15:00Z"
    }
]

try:
    s3.put_object(
        Bucket=BUCKET_NAME,
        Key='questions.json',
        Body=json.dumps(initial_questions, indent=2),
        ContentType='application/json'
    )
    print(f"✓ Initial questions.json uploaded with {len(initial_questions)} sample questions")
except Exception as e:
    print(f"✗ Failed to upload questions.json: {e}")
    exit(1)

# Step 3: Verify
print(f"\nVerifying setup...")
try:
    response = s3.get_object(Bucket=BUCKET_NAME, Key='questions.json')
    content = json.loads(response['Body'].read().decode('utf-8'))
    print(f"✓ Verification complete: {len(content)} questions in S3")
    print("\n✓ All done! Your S3 setup is ready.")
    print(f"\nBucket: s3://{BUCKET_NAME}")
    print(f"Region: ap-southeast-2")
    print(f"File: questions.json ({len(content)} questions)")
except Exception as e:
    print(f"✗ Verification failed: {e}")
    exit(1)
