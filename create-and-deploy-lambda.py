#!/usr/bin/env python3
"""
Create Lambda function (if not exists) and deploy code + API Gateway
"""
import boto3
import json
import sys
import zipfile
import io
from pathlib import Path

PROFILE = "parlimen"
REGION = "ap-southeast-2"
LAMBDA_NAME = "etanya-lambda"
API_NAME = "etanya-api"
BUCKET_NAME = "etanya-questions-prod"
ROLE_NAME = "etanya-lambda-role"

ENV_VARS = {
    "QUESTIONS_BUCKET": BUCKET_NAME,
    "SIMILARITY_THRESHOLD": "0.90",
    "DEMO_USERNAME": "demo@example.com",
    "DEMO_PASSWORD": "demo123",
    "DEMO1_USERNAME": "demo1@parlimen.gov.my",
    "DEMO1_PASSWORD": "demo123",
    "DEMO2_USERNAME": "demo2@parlimen.gov.my",
    "DEMO2_PASSWORD": "demo123",
    "DEMO3_USERNAME": "demo3@parlimen.gov.my",
    "DEMO3_PASSWORD": "demo123",
    "AWS_ACCOUNT_ID": "",  # Will be filled in
    "QUICK_USER_ARN": "",  # Will be filled in
    "ALLOWED_DOMAIN": "localhost",
}

def print_step(msg):
    print(f"\n{'='*60}")
    print(f"[STEP] {msg}")
    print(f"{'='*60}")

def print_success(msg):
    print(f"✓ {msg}")

def print_error(msg):
    print(f"✗ {msg}")
    sys.exit(1)

def create_lambda_role(iam_client):
    """Create IAM role for Lambda"""
    print_step("Creating/verifying Lambda IAM role")
    
    trust_policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"Service": "lambda.amazonaws.com"},
                "Action": "sts:AssumeRole"
            }
        ]
    }
    
    try:
        # Try to get existing role
        role = iam_client.get_role(RoleName=ROLE_NAME)
        print_success(f"Found existing role: {role['Role']['Arn']}")
        return role['Role']['Arn']
    except:
        try:
            # Create new role
            role = iam_client.create_role(
                RoleName=ROLE_NAME,
                AssumeRolePolicyDocument=json.dumps(trust_policy),
                Description="Role for E-Tanya Lambda function"
            )
            print_success(f"Created new role: {role['Role']['Arn']}")
            
            # Attach basic execution policy
            iam_client.attach_role_policy(
                RoleName=ROLE_NAME,
                PolicyArn="arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
            )
            print_success("Attached basic execution policy")
            
            return role['Role']['Arn']
        except Exception as e:
            print_error(f"Failed to create role: {e}")

def create_lambda_zip():
    """Create zip file from lambda_function.py"""
    print_step("Creating Lambda deployment package")
    
    lambda_file = Path("chatagentquick/lambda_function.py")
    if not lambda_file.exists():
        print_error(f"Lambda file not found: {lambda_file}")
    
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, 'w', zipfile.ZIP_DEFLATED) as zf:
        zf.write(lambda_file, arcname="lambda_function.py")
    
    zip_buffer.seek(0)
    print_success("Lambda zip package created")
    return zip_buffer.read()

def deploy_lambda(session, lambda_client, zip_content, role_arn, account_id):
    """Create or update Lambda function"""
    print_step(f"Deploying Lambda function: {LAMBDA_NAME}")
    
    # Set account ID and QuickSight ARN
    ENV_VARS["AWS_ACCOUNT_ID"] = account_id
    ENV_VARS["QUICK_USER_ARN"] = f"arn:aws:quicksight:{REGION}:{account_id}:user/default/parlimen@pepperlabs.my"
    
    try:
        # Try to get existing function
        func = lambda_client.get_function(FunctionName=LAMBDA_NAME)
        print_success(f"Found existing Lambda: {func['Configuration']['FunctionArn']}")
        
        # Update code
        lambda_client.update_function_code(
            FunctionName=LAMBDA_NAME,
            ZipFile=zip_content
        )
        print_success("Lambda code updated")
        
    except lambda_client.exceptions.ResourceNotFoundException:
        print(f"Creating new Lambda function...")
        try:
            func = lambda_client.create_function(
                FunctionName=LAMBDA_NAME,
                Runtime='python3.12',
                Role=role_arn,
                Handler='lambda_function.lambda_handler',
                Code={'ZipFile': zip_content},
                Timeout=30,
                MemorySize=256,
                Description='E-Tanya MP Question API with duplicate detection'
            )
            print_success(f"Lambda function created: {func['FunctionArn']}")
        except Exception as e:
            print_error(f"Failed to create Lambda: {e}")
    
    # Update environment variables
    print_step("Setting Lambda environment variables")
    try:
        lambda_client.update_function_configuration(
            FunctionName=LAMBDA_NAME,
            Environment={'Variables': ENV_VARS},
            Timeout=30
        )
        print_success("Environment variables configured")
    except Exception as e:
        print_error(f"Failed to set environment variables: {e}")

def attach_s3_policy(iam_client):
    """Attach S3 policy to Lambda role"""
    print_step("Attaching S3 permissions to Lambda role")
    
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Action": [
                    "s3:GetObject",
                    "s3:PutObject"
                ],
                "Resource": f"arn:aws:s3:::{BUCKET_NAME}/*"
            }
        ]
    }
    
    try:
        iam_client.put_role_policy(
            RoleName=ROLE_NAME,
            PolicyName="etanya-s3-access",
            PolicyDocument=json.dumps(policy)
        )
        print_success("S3 policy attached")
    except Exception as e:
        print_error(f"Failed to attach S3 policy: {e}")

def setup_api_gateway(session, lambda_client):
    """Create or update API Gateway"""
    print_step(f"Setting up API Gateway: {API_NAME}")
    
    apigw = session.client('apigateway', region_name=REGION)
    
    try:
        # Find or create API
        apis = apigw.get_rest_apis()
        api_id = None
        for api in apis['items']:
            if api['name'] == API_NAME:
                api_id = api['id']
                print_success(f"Found existing API: {api_id}")
                break
        
        if not api_id:
            api_response = apigw.create_rest_api(
                name=API_NAME,
                description="E-Tanya MP Question API"
            )
            api_id = api_response['id']
            print_success(f"Created new API: {api_id}")
        
        # Get root resource
        resources = apigw.get_resources(restApiId=api_id)
        root_id = resources['items'][0]['id']
        
        # Setup POST method
        lambda_arn = lambda_client.get_function(FunctionName=LAMBDA_NAME)['Configuration']['FunctionArn']
        
        try:
            apigw.get_method(restApiId=api_id, resourceId=root_id, httpMethod='POST')
            print_success("POST method already exists")
        except:
            apigw.put_method(
                restApiId=api_id,
                resourceId=root_id,
                httpMethod='POST',
                authorizationType='NONE'
            )
            
            apigw.put_integration(
                restApiId=api_id,
                resourceId=root_id,
                httpMethod='POST',
                type='AWS_PROXY',
                integrationHttpMethod='POST',
                uri=f"arn:aws:apigateway:{REGION}:lambda:path/2015-03-31/functions/{lambda_arn}/invocations"
            )
            print_success("POST method created")
        
        # Grant API Gateway permission
        try:
            lambda_client.add_permission(
                FunctionName=LAMBDA_NAME,
                StatementId='APIGatewayInvoke',
                Action='lambda:InvokeFunction',
                Principal='apigateway.amazonaws.com'
            )
            print_success("Lambda permission granted")
        except lambda_client.exceptions.ResourceConflictException:
            pass
        
        # Deploy
        apigw.create_deployment(
            restApiId=api_id,
            stageName='prod'
        )
        
        invoke_url = f"https://{api_id}.execute-api.{REGION}.amazonaws.com/prod"
        print_success(f"API Gateway deployed")
        
        return invoke_url
        
    except Exception as e:
        print_error(f"API Gateway setup failed: {e}")

def main():
    print("\n" + "="*60)
    print("E-TANYA: CREATE & DEPLOY LAMBDA + API GATEWAY")
    print("="*60)
    
    # Auth
    print_step("Authenticating with AWS")
    try:
        session = boto3.Session(profile_name=PROFILE, region_name=REGION)
        sts = session.client('sts')
        identity = sts.get_caller_identity()
        account_id = identity['Account']
        print_success(f"Authenticated: {identity['Arn']}")
    except Exception as e:
        print_error(f"Auth failed: {e}\nRun: aws sso login --profile parlimen")
    
    # Verify S3
    print_step("Verifying S3 bucket")
    try:
        s3 = session.client('s3')
        s3.head_bucket(Bucket=BUCKET_NAME)
        print_success(f"S3 bucket ready: {BUCKET_NAME}")
    except Exception as e:
        print_error(f"S3 not found: {e}")
    
    # Create role
    iam = session.client('iam')
    role_arn = create_lambda_role(iam)
    
    # Create zip
    zip_content = create_lambda_zip()
    
    # Deploy Lambda
    lambda_client = session.client('lambda', region_name=REGION)
    deploy_lambda(session, lambda_client, zip_content, role_arn, account_id)
    
    # Attach S3 permissions
    attach_s3_policy(iam)
    
    # Setup API Gateway
    invoke_url = setup_api_gateway(session, lambda_client)
    
    print_step("✅ DEPLOYMENT COMPLETE")
    print(f"""
Lambda: {LAMBDA_NAME}
API Gateway: {API_NAME}
Endpoint: {invoke_url}

NEXT STEPS:
1. Add this URL to QuickChat OpenAPI Action:
   {invoke_url}

2. Add disclaimer to agent persona (see AGENT_PERSONA_DISCLAIMER.md)

3. Test with:
   $env:LAMBDA_URL = "{invoke_url}"
   .\\test-duplicate-detection.ps1
    """)

if __name__ == '__main__':
    main()
