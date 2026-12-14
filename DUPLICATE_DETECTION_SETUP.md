# E-Tanya Duplicate Question Detection System

Complete setup and testing guide for the MP parliamentary question duplicate detection system integrated with AWS Lambda, S3, and Quick Chat.

## System Architecture

```
┌─────────────────┐
│   Quick Chat    │
│  (Embedded)     │
│                 │
│  MP says        │
│  "hantar"       │
└────────┬────────┘
         │
         │ POST /submit-question
         │ (via OpenAPI Action)
         │
         ▼
┌─────────────────────────────────┐
│   Lambda Function               │
│  - Login handler                │
│  - Duplicate detection handler  │
│  - Fuzzy matching (90% threshold)
└────────┬────────────────────────┘
         │
         ├─────────────────────┐
         │                     │
         ▼                     ▼
    ┌─────────┐           ┌──────────┐
    │ QuickSight
    │ for auth
    │                     │  S3      │
    │                     │ questions
    │                     │ .json
    └─────────┘           └──────────┘
```

## Files Overview

| File | Purpose |
|------|---------|
| `lambda_function.py` | AWS Lambda handler (login + duplicate detection) |
| `openapi-spec.yaml` | OpenAPI spec for Quick Chat integration |
| `test-duplicate-detection.ps1` | PowerShell test script |
| `test-duplicate-detection.sh` | Bash test script |
| `setup-s3-sso.py` | Setup script for S3 bucket with SSO |
| `questions.json` | Sample initial questions in S3 |

## Prerequisites

- AWS Account with parlimen profile configured (SSO)
- Python 3.12+ with boto3
- Existing AWS Lambda function
- S3 bucket created (`etanya-questions-prod`)
- Quick Chat agent configured in QuickSight

## Setup Instructions

### Step 1: Create S3 Bucket

```powershell
cd c:\Users\hp\Downloads\E-Tanya
python setup-s3-sso.py
```

This will:
- Create S3 bucket `etanya-questions-prod` in `ap-southeast-2`
- Upload initial `questions.json` with 3 sample questions
- Verify setup with GET check

**Output:**
```
✓ Bucket 'etanya-questions-prod' created successfully
✓ Initial questions.json uploaded with 3 sample questions
✓ Verification complete: 3 questions in S3
✓ All done! Your S3 setup is ready.
```

### Step 2: Update Lambda Function

The Lambda function in `amazon-quick-portal/lambda_function.py` already includes:

✓ S3 client initialization  
✓ Fuzzy matching function (`calculate_similarity()`)  
✓ Duplicate detection (`find_duplicate()`)  
✓ Question saving (`save_question_to_s3()`)  
✓ Request routing (`action` parameter handling)

**Deploy to AWS:**

```powershell
# Using AWS CLI
aws lambda update-function-code \
    --function-name etanya-lambda \
    --zip-file fileb://lambda_function.zip \
    --profile parlimen \
    --region ap-southeast-2

# Or upload the lambda_function.py via AWS Console:
# 1. Go to Lambda console
# 2. Select your function
# 3. Upload lambda_function.py as new version
```

**Update Lambda Environment Variables:**

```
QUESTIONS_BUCKET=etanya-questions-prod
SIMILARITY_THRESHOLD=0.90
AWS_ACCOUNT_ID=<your-account-id>
QUICK_USER_ARN=<your-quicksight-user-arn>
ALLOWED_DOMAIN=<your-domain>
DEMO_USERNAME=demo@example.com
DEMO_PASSWORD=<password>
DEMO1_USERNAME=demo1@parlimen.gov.my
DEMO1_PASSWORD=<password>
DEMO2_USERNAME=demo2@parlimen.gov.my
DEMO2_PASSWORD=<password>
DEMO3_USERNAME=demo3@parlimen.gov.my
DEMO3_PASSWORD=<password>
```

### Step 3: Configure Lambda IAM Permissions

The Lambda execution role needs S3 permissions:

**Policy:**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject"
      ],
      "Resource": "arn:aws:s3:::etanya-questions-prod/*"
    }
  ]
}
```

Attach this to the Lambda execution role.

### Step 4: Setup API Gateway

Create API Gateway to expose Lambda:

1. Create new REST API
2. Create POST method pointing to Lambda
3. Add CORS headers
4. Deploy to `prod` stage
5. Copy the invoke URL

**Example URL:** `https://abc123.execute-api.ap-southeast-2.amazonaws.com/prod`

### Step 5: Configure Quick Chat Integration

In QuickSight:

1. Go to your QuickChat agent
2. Add OpenAPI Action:
   - Name: `submitQuestion`
   - Method: POST
   - URL: (Lambda API Gateway URL)
   - Body: Use `openapi-spec.yaml` as reference
3. Save and test

**Agent Instruction to add:**
```
When MP says "hantar" or "hantar soalan":
1. Collect the question text
2. Call the submitQuestion action with:
   - action: "submit-question"
   - question: (the MP's question)
   - type: "lisan" (for oral) or "bertulis" (for written)
3. If response.success = true: Reply "Soalan anda telah disimpan dengan berjaya"
4. If response.success = false: Reply "Soalan anda 91% sama dengan soalan YB [name]. Butir pertama: '[matched_question]'"
```

## Lambda Function Details

### Endpoints

#### `action=login`
**Request:**
```json
{
  "username": "demo1@parlimen.gov.my",
  "password": "password123",
  "action": "login"
}
```

**Response (Success 200):**
```json
{
  "url": "https://quicksight-embed-url...",
  "mpName": "YB Dato' Ahmad",
  "constituency": "Kawasan Klang",
  "mpId": "mp001"
}
```

**Response (Error 401):**
```json
{
  "error": "Nama pengguna atau kata laluan salah"
}
```

#### `action=submit-question`
**Request:**
```json
{
  "username": "demo1@parlimen.gov.my",
  "password": "password123",
  "action": "submit-question",
  "question": "Berapa peruntukan untuk pendidikan?",
  "type": "lisan"
}
```

**Response (Unique - Success 200):**
```json
{
  "success": true,
  "message": "Soalan telah disimpan dengan berjaya",
  "questionId": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Response (Duplicate Warning - Success 200):**
```json
{
  "success": false,
  "warning": "Soalan ini serupa dengan soalan yang telah dikemukakan sebelumnya",
  "similarity": 92.5,
  "matchedQuestion": "Berapa peruntukan untuk sektor pendidikan?",
  "matchedMpName": "YB Ahmad",
  "matchedMpId": "mp001"
}
```

### Duplicate Detection Logic

**Similarity Calculation:**
- Uses Python `difflib.SequenceMatcher` (Levenshtein distance)
- Threshold: **90%** (configurable via `SIMILARITY_THRESHOLD` env var)
- Comparison: lowercase, strip whitespace

**Algorithm:**
```python
for existing_question in s3_questions:
    similarity = calculate_similarity(new_question, existing_question)
    if similarity >= 0.90:
        return {
            "isDuplicate": True,
            "similarity": similarity * 100,
            "matchedQuestion": existing_question["question"],
            "matchedMpName": existing_question["mpName"]
        }
return {"isDuplicate": False}
```

## Testing

### Test 1: PowerShell (Windows)

```powershell
# Set Lambda URL
$env:LAMBDA_URL = "https://your-api-gateway-url/prod"

# Run test
.\test-duplicate-detection.ps1
```

**Expected Output:**
```
[STEP] 1. Login with MP credentials
✓ Login successful
  MP: YB Dato' Ahmad Bin Khalil
  ...

[STEP] 2. Submit unique question
✓ Question submitted successfully
  ID: 550e8400-...

[STEP] 3. Submit similar question (90%+ match - should warn)
✓ Duplicate detected correctly!
  Similarity: 92.5%
  Matched MP: YB Ahmad
  ...
```

### Test 2: Bash (Linux/Mac)

```bash
# Set Lambda URL
export LAMBDA_URL="https://your-api-gateway-url/prod"

# Run test
bash test-duplicate-detection.sh
```

### Test 3: Manual curl

```bash
# Step 1: Login
curl -X POST \
  -H "Content-Type: application/json" \
  -d '{"username":"demo1@parlimen.gov.my","password":"demo123","action":"login"}' \
  https://your-api-gateway-url/prod

# Step 2: Submit question
curl -X POST \
  -H "Content-Type: application/json" \
  -d '{"username":"demo1@parlimen.gov.my","password":"demo123","action":"submit-question","question":"Berapa peruntukan pendidikan?","type":"lisan"}' \
  https://your-api-gateway-url/prod

# Step 3: Submit similar question
curl -X POST \
  -H "Content-Type: application/json" \
  -d '{"username":"demo2@parlimen.gov.my","password":"demo123","action":"submit-question","question":"Berapa dana untuk pendidikan sektor?","type":"lisan"}' \
  https://your-api-gateway-url/prod

# Expected: success=false, similarity=~92
```

## S3 Storage Format

**Location:** `s3://etanya-questions-prod/questions.json`

**Structure:**
```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "mpId": "mp001",
    "mpName": "YB Dato' Ahmad Bin Khalil",
    "mpEmail": "demo1@parlimen.gov.my",
    "question": "Berapa peruntukan untuk sektor pendidikan tahun depan?",
    "type": "lisan",
    "timestamp": "2024-01-15T10:30:00Z"
  },
  ...
]
```

**Append Pattern:**
1. Fetch current `questions.json`
2. Add new question with UUID + timestamp
3. Put updated JSON back to S3

## OpenAPI Integration

The `openapi-spec.yaml` file defines:

- **Paths:** POST `/` (dual endpoint for login and submit-question)
- **Schemas:** LoginRequest, SubmitQuestionRequest, LoginResponse, SubmitSuccessResponse, SubmitDuplicateResponse
- **Security:** Basic auth (username/password in body)
- **Error Codes:** 400, 401, 500

Use this spec to configure OpenAPI Action in QuickChat.

## Troubleshooting

### "Unable to locate credentials"
- Check SSO session: `aws sts get-caller-identity --profile parlimen`
- Re-authenticate: `aws sso login --profile parlimen`

### "Lambda returns 403 Forbidden"
- Verify IAM role has S3 permissions
- Check env vars are set in Lambda

### "Duplicate detection not working"
- Check `SIMILARITY_THRESHOLD` (should be 0.90 = 90%)
- Verify questions are in S3: `aws s3api get-object --bucket etanya-questions-prod --key questions.json -`

### "No credentials found in session"
- Ensure boto3 is using parlimen profile: `profile_name='parlimen'`
- Check `~/.aws/credentials` and `~/.aws/config` exist

## Production Checklist

- [ ] Lambda function deployed and tested
- [ ] API Gateway URL configured
- [ ] IAM role has S3 read/write permissions
- [ ] Environment variables set (all DEMO_* credentials)
- [ ] S3 bucket versioning enabled (optional, for safety)
- [ ] CloudWatch logs monitored
- [ ] QuickChat OpenAPI Action configured
- [ ] Test script passes all 5 steps
- [ ] Manual curl testing successful
- [ ] Agent instructions updated in QuickSight

## Next Steps

1. **Quick Chat Integration:**
   - Add OpenAPI Action to your QuickChat agent
   - Test "hantar" command flow end-to-end

2. **Frontend Integration (if needed):**
   - Add "Hantar Soalan" button that calls Lambda directly
   - Fallback if QuickChat actions not available in embedded mode

3. **Monitoring:**
   - Set up CloudWatch alarms for Lambda errors
   - Monitor S3 object count growth
   - Track duplicate detection rate

4. **Scaling:**
   - Consider DynamoDB for concurrent writes (append pattern)
   - Add question versioning/history
   - Implement approval workflow

## Support

For issues:
1. Check CloudWatch Lambda logs: `aws logs tail /aws/lambda/etanya-lambda --follow --profile parlimen`
2. Verify S3 contents: `aws s3api get-object --bucket etanya-questions-prod --key questions.json - --profile parlimen | jq .`
3. Test Lambda directly: `aws lambda invoke --function-name etanya-lambda --payload '{"action":"login","username":"demo1@parlimen.gov.my","password":"demo123"}' response.json --profile parlimen`
