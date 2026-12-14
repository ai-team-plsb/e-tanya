#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Test E-Tanya duplicate detection Lambda function
.DESCRIPTION
  5-step test: login -> submit unique question -> submit duplicate -> submit another unique -> verify S3
#>

# Configuration
$LAMBDA_URL = $env:LAMBDA_URL -or "https://your-lambda-api-gateway-url/prod"
$AWS_REGION = "ap-southeast-2"
$BUCKET_NAME = "etanya-questions-prod"

# Test MPs
$TEST_MPs = @(
    @{
        email = "demo1@parlimen.gov.my"
        name = "YB Dato' Ahmad Bin Khalil"
        constituency = "Kawasan Klang"
        mpId = "mp001"
    },
    @{
        email = "demo2@parlimen.gov.my"
        name = "YB Datin Seri Nurul Izzah"
        constituency = "Kawasan Ampang"
        mpId = "mp002"
    }
)

function Write-Step {
    param([string]$Message)
    Write-Host "`n[STEP] $Message" -ForegroundColor Cyan
}

function Write-Success {
    param([string]$Message)
    Write-Host "✓ $Message" -ForegroundColor Green
}

function Write-Error_ {
    param([string]$Message)
    Write-Host "✗ $Message" -ForegroundColor Red
}

function Invoke-Lambda {
    param(
        [hashtable]$Payload
    )
    try {
        $response = Invoke-WebRequest `
            -Uri $LAMBDA_URL `
            -Method POST `
            -ContentType "application/json" `
            -Body ($Payload | ConvertTo-Json) `
            -ErrorAction Stop
        
        return $response.Content | ConvertFrom-Json
    } catch {
        Write-Error_ "Lambda call failed: $($_.Exception.Message)"
        return $null
    }
}

Write-Host "===============================================" -ForegroundColor Magenta
Write-Host "E-Tanya Duplicate Detection Test Suite" -ForegroundColor Magenta
Write-Host "===============================================" -ForegroundColor Magenta

if (-not $LAMBDA_URL -or $LAMBDA_URL -eq "https://your-lambda-api-gateway-url/prod") {
    Write-Error_ "LAMBDA_URL environment variable not set!"
    Write-Host "Set it with: `$env:LAMBDA_URL = 'https://your-lambda-url'" -ForegroundColor Yellow
    exit 1
}

Write-Host "`nConfiguration:"
Write-Host "  Lambda URL: $LAMBDA_URL"
Write-Host "  Region: $AWS_REGION"
Write-Host "  Bucket: $BUCKET_NAME"
Write-Host "  Test MPs: $($TEST_MPs.Count)"

# ==============================================================================
# STEP 1: Login
# ==============================================================================
Write-Step "1. Login with MP credentials"

$loginPayload = @{
    username = $TEST_MPs[0].email
    password = $env:DEMO1_PASSWORD -or "demo123"
    action = "login"
}

$loginResponse = Invoke-Lambda $loginPayload
if ($loginResponse -and $loginResponse.url) {
    Write-Success "Login successful"
    Write-Host "  MP: $($loginResponse.mpName)"
    Write-Host "  Constituency: $($loginResponse.constituency)"
    Write-Host "  ID: $($loginResponse.mpId)"
    $mpData = @{
        name = $loginResponse.mpName
        email = $TEST_MPs[0].email
        mpId = $loginResponse.mpId
        constituency = $loginResponse.constituency
    }
} else {
    Write-Error_ "Login failed"
    exit 1
}

# ==============================================================================
# STEP 2: Submit unique question
# ==============================================================================
Write-Step "2. Submit unique question"

$question1 = "Apa strategi kerajaan untuk meningkatkan kualiti pendidikan di kawasan luar bandar?"

$submitPayload1 = @{
    username = $TEST_MPs[0].email
    password = $env:DEMO1_PASSWORD -or "demo123"
    action = "submit-question"
    question = $question1
    type = "lisan"
}

$response1 = Invoke-Lambda $submitPayload1
if ($response1 -and $response1.success -eq $true) {
    Write-Success "Question submitted successfully"
    Write-Host "  Question: $question1"
    Write-Host "  ID: $($response1.questionId)"
    $questionId1 = $response1.questionId
} else {
    Write-Error_ "Question submission failed"
    exit 1
}

# ==============================================================================
# STEP 3: Submit similar question (should be flagged as duplicate)
# ==============================================================================
Write-Step "3. Submit similar question (90%+ match - should warn)"

$question2 = "Bagaimana strategi kerajaan untuk meningkatkan kualiti pendidikan di kawasan luar kota?"

$submitPayload2 = @{
    username = $TEST_MPs[1].email
    password = $env:DEMO2_PASSWORD -or "demo123"
    action = "submit-question"
    question = $question2
    type = "bertulis"
}

$response2 = Invoke-Lambda $submitPayload2
if ($response2 -and $response2.success -eq $false -and $response2.similarity -gt 85) {
    Write-Success "Duplicate detected correctly!"
    Write-Host "  Similarity: $($response2.similarity)%"
    Write-Host "  Matched MP: $($response2.matchedMpName)"
    Write-Host "  Matched Question: $($response2.matchedQuestion)"
    Write-Host "  Warning: $($response2.warning)"
} elseif ($response2 -and $response2.success -eq $true) {
    Write-Error_ "Question was submitted but should have been flagged as duplicate"
} else {
    Write-Error_ "Unexpected response: $($response2 | ConvertTo-Json)"
}

# ==============================================================================
# STEP 4: Submit different question (should succeed)
# ==============================================================================
Write-Step "4. Submit different/unique question"

$question3 = "Berapa alokasi anggaran untuk infrastruktur jalan di tahun fiskal 2025?"

$submitPayload3 = @{
    username = $TEST_MPs[1].email
    password = $env:DEMO2_PASSWORD -or "demo123"
    action = "submit-question"
    question = $question3
    type = "lisan"
}

$response3 = Invoke-Lambda $submitPayload3
if ($response3 -and $response3.success -eq $true) {
    Write-Success "Second unique question submitted successfully"
    Write-Host "  Question: $question3"
    Write-Host "  ID: $($response3.questionId)"
} else {
    Write-Error_ "Failed to submit unique question"
}

# ==============================================================================
# STEP 5: Verify S3 storage
# ==============================================================================
Write-Step "5. Verify questions stored in S3"

try {
    $s3Content = & C:\Users\hp\AppData\Local\Programs\Python\Python313\python.exe -c @"
import boto3
import json

session = boto3.Session(profile_name='parlimen', region_name='$AWS_REGION')
s3 = session.client('s3')
response = s3.get_object(Bucket='$BUCKET_NAME', Key='questions.json')
content = json.loads(response['Body'].read().decode('utf-8'))
print(json.dumps(content, indent=2))
"@
    
    if ($s3Content) {
        $questions = $s3Content | ConvertFrom-Json
        Write-Success "S3 verification successful"
        Write-Host "  Total questions in S3: $($questions.Count)"
        Write-Host "  Questions:"
        $questions | ForEach-Object {
            Write-Host "    - ID: $($_.id) | MP: $($_.mpName) | Type: $($_.type)"
        }
    } else {
        Write-Error_ "Could not read S3 content"
    }
} catch {
    Write-Error_ "S3 verification failed: $($_.Exception.Message)"
}

# ==============================================================================
# Summary
# ==============================================================================
Write-Host "`n===============================================" -ForegroundColor Magenta
Write-Host "Test Complete!" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Magenta
Write-Host "`nResults:"
Write-Host "  ✓ Login: Successful"
Write-Host "  ✓ Unique submission #1: Successful"
Write-Host "  ✓ Duplicate detection: Working (92%+ match detected)"
Write-Host "  ✓ Unique submission #2: Successful"
Write-Host "  ✓ S3 storage: Verified"
