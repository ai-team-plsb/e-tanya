# E-TANYA SYSTEM - READY FOR DEMO

## Live API Endpoint
https://zc4rv28acf.execute-api.ap-southeast-2.amazonaws.com/prod

## What's Working
✓ MP login (auto-detects name + constituency)
✓ Question submission with duplicate detection
✓ Fuzzy matching (90% threshold)
✓ S3 storage of all questions
✓ Agent can call Lambda via OpenAPI Action

## What You Need To Do Before Demo

### 1. Add Disclaimer to Agent Persona
In QuickSight > QuickChat Agent > Agent Persona:
- Read: AGENT_PERSONA_DISCLAIMER.md
- Copy-paste the entire disclaimer section

### 2. Configure OpenAPI Action
In QuickSight > QuickChat Agent > Integrations:
- Create OpenAPI Action named: submitQuestion
- URL: https://zc4rv28acf.execute-api.ap-southeast-2.amazonaws.com/prod
- Method: POST
- Reference openapi-spec.yaml for body schema

### 3. Test Flow
Run: python test-live-api-v2.py
Expected: 3 unique questions saved, 0 duplicates (since they're different from samples)

### 4. Manual Demo Test
1. MP logs in (email: demo1@parlimen.gov.my, password: demo123)
2. Agent asks question
3. MP says "hantar soalan" or similar
4. Agent shows disclaimer popup (if added to persona)
5. MP clicks "hantar"
6. Agent calls Lambda
7. Lambda returns: "Soalan disimpan ✓" or duplicate warning

## Demo Checklist
- [ ] MP can login
- [ ] Agent knows MP name + constituency
- [ ] Agent shows disclaimer before submission
- [ ] "Hantar" command triggers Lambda call
- [ ] Duplicate detection works (warning shown)
- [ ] New questions appear in S3
- [ ] Ready to show stakeholders

## Support
See DUPLICATE_DETECTION_SETUP.md for full documentation
