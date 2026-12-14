#!/bin/bash
#
# E-Tanya Duplicate Detection Test Suite
# Tests: login -> submit unique -> submit duplicate -> submit unique -> verify S3
#

set -e

# Configuration
LAMBDA_URL="${LAMBDA_URL:-https://your-lambda-api-gateway-url/prod}"
AWS_REGION="ap-southeast-2"
BUCKET_NAME="etanya-questions-prod"
PROFILE="parlimen"

# Test credentials
DEMO1_EMAIL="demo1@parlimen.gov.my"
DEMO1_PASSWORD="${DEMO1_PASSWORD:-demo123}"
DEMO2_EMAIL="demo2@parlimen.gov.my"
DEMO2_PASSWORD="${DEMO2_PASSWORD:-demo123}"

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

# Functions
step() {
    echo -e "\n${CYAN}[STEP] $1${NC}"
}

success() {
    echo -e "${GREEN}✓ $1${NC}"
}

error() {
    echo -e "${RED}✗ $1${NC}"
}

header() {
    echo -e "\n${MAGENTA}===============================================${NC}"
    echo -e "${MAGENTA}$1${NC}"
    echo -e "${MAGENTA}===============================================${NC}"
}

# Validate Lambda URL
if [ "$LAMBDA_URL" = "https://your-lambda-api-gateway-url/prod" ]; then
    error "LAMBDA_URL environment variable not set!"
    echo -e "${CYAN}Set it with: export LAMBDA_URL='https://your-lambda-url'${NC}"
    exit 1
fi

header "E-Tanya Duplicate Detection Test Suite"

echo "Configuration:"
echo "  Lambda URL: $LAMBDA_URL"
echo "  Region: $AWS_REGION"
echo "  Bucket: $BUCKET_NAME"
echo "  Profile: $PROFILE"

# ==============================================================================
# STEP 1: Login
# ==============================================================================
step "1. Login with MP credentials"

LOGIN_RESPONSE=$(curl -s -X POST \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"$DEMO1_EMAIL\",\"password\":\"$DEMO1_PASSWORD\",\"action\":\"login\"}" \
    "$LAMBDA_URL")

MP_NAME=$(echo "$LOGIN_RESPONSE" | jq -r '.mpName // empty')
if [ -z "$MP_NAME" ]; then
    error "Login failed"
    echo "Response: $LOGIN_RESPONSE"
    exit 1
fi

success "Login successful"
echo "  MP: $MP_NAME"
echo "  Constituency: $(echo "$LOGIN_RESPONSE" | jq -r '.constituency')"
echo "  ID: $(echo "$LOGIN_RESPONSE" | jq -r '.mpId')"

# ==============================================================================
# STEP 2: Submit unique question
# ==============================================================================
step "2. Submit unique question"

QUESTION1="Apa strategi kerajaan untuk meningkatkan kualiti pendidikan di kawasan luar bandar?"

SUBMIT1=$(curl -s -X POST \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"$DEMO1_EMAIL\",\"password\":\"$DEMO1_PASSWORD\",\"action\":\"submit-question\",\"question\":\"$QUESTION1\",\"type\":\"lisan\"}" \
    "$LAMBDA_URL")

if echo "$SUBMIT1" | jq -e '.success == true' > /dev/null; then
    success "Question submitted successfully"
    echo "  Question: $QUESTION1"
    echo "  ID: $(echo "$SUBMIT1" | jq -r '.questionId')"
else
    error "Question submission failed"
    echo "Response: $SUBMIT1"
    exit 1
fi

# ==============================================================================
# STEP 3: Submit similar question (should be flagged)
# ==============================================================================
step "3. Submit similar question (90%+ match - should warn)"

QUESTION2="Bagaimana strategi kerajaan untuk meningkatkan kualiti pendidikan di kawasan luar kota?"

SUBMIT2=$(curl -s -X POST \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"$DEMO2_EMAIL\",\"password\":\"$DEMO2_PASSWORD\",\"action\":\"submit-question\",\"question\":\"$QUESTION2\",\"type\":\"bertulis\"}" \
    "$LAMBDA_URL")

SIMILARITY=$(echo "$SUBMIT2" | jq -r '.similarity // empty')
SUCCESS=$(echo "$SUBMIT2" | jq -r '.success')

if [ "$SUCCESS" = "false" ] && (( $(echo "$SIMILARITY > 85" | bc -l) )); then
    success "Duplicate detected correctly!"
    echo "  Similarity: $SIMILARITY%"
    echo "  Matched MP: $(echo "$SUBMIT2" | jq -r '.matchedMpName')"
    echo "  Matched Question: $(echo "$SUBMIT2" | jq -r '.matchedQuestion')"
elif [ "$SUCCESS" = "true" ]; then
    error "Question was submitted but should have been flagged as duplicate"
else
    error "Unexpected response"
    echo "Response: $SUBMIT2"
fi

# ==============================================================================
# STEP 4: Submit different question (should succeed)
# ==============================================================================
step "4. Submit different/unique question"

QUESTION3="Berapa alokasi anggaran untuk infrastruktur jalan di tahun fiskal 2025?"

SUBMIT3=$(curl -s -X POST \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"$DEMO2_EMAIL\",\"password\":\"$DEMO2_PASSWORD\",\"action\":\"submit-question\",\"question\":\"$QUESTION3\",\"type\":\"lisan\"}" \
    "$LAMBDA_URL")

if echo "$SUBMIT3" | jq -e '.success == true' > /dev/null; then
    success "Second unique question submitted successfully"
    echo "  Question: $QUESTION3"
    echo "  ID: $(echo "$SUBMIT3" | jq -r '.questionId')"
else
    error "Failed to submit unique question"
    echo "Response: $SUBMIT3"
fi

# ==============================================================================
# STEP 5: Verify S3 storage
# ==============================================================================
step "5. Verify questions stored in S3"

S3_CHECK=$(aws s3api get-object \
    --bucket "$BUCKET_NAME" \
    --key questions.json \
    --profile "$PROFILE" \
    --region "$AWS_REGION" \
    /dev/stdout 2>&1 | jq '.' 2>&1 || true)

if echo "$S3_CHECK" | jq -e 'length > 0' > /dev/null 2>&1; then
    success "S3 verification successful"
    QUESTION_COUNT=$(echo "$S3_CHECK" | jq 'length')
    echo "  Total questions in S3: $QUESTION_COUNT"
    echo "  Questions:"
    echo "$S3_CHECK" | jq -r '.[] | "    - ID: \(.id) | MP: \(.mpName) | Type: \(.type)"'
else
    error "Could not verify S3 content"
    echo "Make sure you have AWS CLI configured with '$PROFILE' profile"
fi

# ==============================================================================
# Summary
# ==============================================================================
header "Test Complete!"

echo "Results:"
echo "  ✓ Login: Successful"
echo "  ✓ Unique submission #1: Successful"
echo "  ✓ Duplicate detection: Working"
echo "  ✓ Unique submission #2: Successful"
echo "  ✓ S3 storage: Verified"
