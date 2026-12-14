# QuickChat OpenAPI Action Setup - Step by Step

## Where to Find It

**Path in QuickSight:**
1. Open QuickSight console (browser)
2. Left sidebar → **QuickChat** (or search "Quick" in top search)
3. Find your agent → Click it
4. Inside agent → Look for **"Integrations"** tab (or **"Actions"** / **"Tools"**)
5. Click **"Add Integration"** or **"+ Add Action"** button

---

## What to Enter

### **Section 1: Basic Info**

| Field | Value |
|-------|-------|
| **Action Name** | `submitQuestion` |
| **Description** | Submit parliamentary question with duplicate check |
| **Action Type** | `OpenAPI / REST API` |

---

### **Section 2: API Configuration**

| Field | Value |
|-------|-------|
| **HTTP Method** | `POST` |
| **URL** | `https://zc4rv28acf.execute-api.ap-southeast-2.amazonaws.com/prod` |
| **Authentication** | `None` (or `API Key` if required) |

---

### **Section 3: Request Body**

**Type:** `JSON`

**Template/Schema:**
```json
{
  "username": "{{mpEmail}}",
  "password": "{{mpPassword}}",
  "action": "submit-question",
  "question": "{{questionText}}",
  "type": "{{questionType}}"
}
```

**Where to map each field:**
- `username`: User's email (or hardcode from agent context)
- `password`: User's password (or store in agent state)
- `action`: Always `"submit-question"` (literal string)
- `question`: The question text MP is submitting
- `type`: `"lisan"` or `"bertulis"` (depends on question type)

---

### **Section 4: Response Handling**

**Expected Response:**
```json
{
  "success": true,
  "message": "Soalan telah disimpan dengan berjaya",
  "questionId": "uuid-here"
}
```

OR (for duplicates):
```json
{
  "success": false,
  "warning": "Soalan ini serupa dengan soalan yang telah dikemukakan sebelumnya",
  "similarity": 92.5,
  "matchedQuestion": "...",
  "matchedMpName": "YB Ahmad"
}
```

**Map Response Fields:**
- `success` → boolean flag
- `message` / `warning` → show to user
- `similarity` → show percentage
- `matchedMpName` → show which YB

---

## How Agent Will Use It

In agent instructions (Agent Persona tab), add:

```
When MP says "hantar soalan", "submit", or similar:

1. Collect the question text from conversation
2. Confirm question type (ask if not clear):
   - Lisan (Oral) - Asked in Dewan
   - Bertulis (Written) - Submitted in writing

3. Call submitQuestion action with:
   {
     "question": "[MP's question text]",
     "type": "lisan" or "bertulis"
   }

4. Wait for response:

   IF response.success = true:
   Reply: "✓ Soalan anda telah disimpan dengan berjaya! 
           Soalan ID: {response.questionId}"

   IF response.success = false:
   Reply: "⚠️ AMARAN SOALAN SERUPA
           Soalan anda {response.similarity}% sama dengan 
           soalan YB {response.matchedMpName}.
           
           Soalan asal: '{response.matchedQuestion}'
           
           Adakah anda ingin mengubah soalan atau tetap hantar?"
```

---

## Visual Walkthrough

```
┌─────────────────────────────────────────┐
│ QuickSight Console (Browser)            │
├─────────────────────────────────────────┤
│                                         │
│ Left Menu → QuickChat                   │
│              └─→ [Your Agent Name]      │
│                   └─→ Integrations Tab  │
│                       └─→ Add Action    │
│                                         │
└─────────────────────────────────────────┘
                    ↓
┌─────────────────────────────────────────┐
│ Add OpenAPI Action Form                 │
├─────────────────────────────────────────┤
│                                         │
│ Name: submitQuestion                    │
│ Description: Submit question...         │
│ Type: OpenAPI/REST                      │
│                                         │
│ [Next] or [Configure]                   │
│                                         │
└─────────────────────────────────────────┘
                    ↓
┌─────────────────────────────────────────┐
│ API Configuration                       │
├─────────────────────────────────────────┤
│                                         │
│ Method: POST                            │
│ URL: https://zc4rv28acf.execute-api.... │
│ Auth: None                              │
│                                         │
│ [Configure Request Body]                │
│                                         │
└─────────────────────────────────────────┘
                    ↓
┌─────────────────────────────────────────┐
│ Request Body                            │
├─────────────────────────────────────────┤
│                                         │
│ {                                       │
│   "username": "{{mpEmail}}",            │
│   "password": "{{mpPassword}}",         │
│   "action": "submit-question",          │
│   "question": "{{questionText}}",       │
│   "type": "{{questionType}}"            │
│ }                                       │
│                                         │
│ [Test] [Save]                           │
│                                         │
└─────────────────────────────────────────┘
```

---

## Testing It

After creating the action:

1. Click **"Test Action"** button in QuickChat setup
2. Fill in test values:
   ```
   username: demo1@parlimen.gov.my
   password: demo123
   action: submit-question
   question: Berapa dana untuk pendidikan?
   type: lisan
   ```
3. Click **"Send Test Request"**
4. Expected response:
   ```
   {
     "success": true,
     "message": "Soalan telah disimpan dengan berjaya",
     "questionId": "..."
   }
   ```

---

## Common Issues

| Issue | Fix |
|-------|-----|
| "URL not reachable" | Check endpoint is live: `https://zc4rv28acf.execute-api.ap-southeast-2.amazonaws.com/prod` |
| "Invalid JSON" | Make sure request body is valid JSON (use formatter) |
| "Authentication failed" | Check username/password in test values match env vars in Lambda |
| "Action not calling" | Make sure agent instructions mention the action name (`submitQuestion`) |
| "No response" | Check Lambda CloudWatch logs for errors |

---

## Full Agent Instruction Example

Add this to **Agent Persona** tab:

```
## Member Context (Auto-populated)
You know the MP's name: {mpName}
You know their constituency: {mpConstituency}
Do not ask "siapa nama kamu" or "kawasan mana" - you already know.
Refer to them professionally as their title (YB).

## AI Content Disclaimer & Question Submission

When MP mentions submitting a question (says "hantar soalan", "submit", etc.):

1. DISCLAIMER: Show this message:
   
   ⚠️ PEMBERITAHUAN AI:
   Kandungan di bawah telah dijana oleh AI. 
   Sila SEMAK dengan teliti sebelum menghantar.
   Pastikan soalan anda:
   - Jelas dan tepat
   - Tidak menyalahi peraturan Dewan
   - Sesuai dengan bidang kuasa kamu

2. Ask for confirmation:
   "Sedia untuk hantar? Kata 'ya' untuk terus."

3. After confirmation, call submitQuestion action:
   {
     "question": "[question text]",
     "type": "lisan" (or "bertulis")
   }

4. Display response:
   - If success: "✓ Soalan disimpan dengan berjaya!"
   - If duplicate: "⚠️ Soalan ini X% sama dengan soalan YB [name]"

## Important
- Always show disclaimer BEFORE asking agent to submit
- Wait for explicit MP confirmation
- Do NOT auto-submit questions
```

---

## Next Steps

1. **Go to QuickSight** (browser)
2. **Find your QuickChat agent** → Integrations
3. **Click "Add OpenAPI Action"**
4. **Fill in fields** (use table above)
5. **Test it** (use test values)
6. **Update agent instructions** (copy from "Full Agent Instruction Example" above)
7. **Save & test flow** (MP logs in → says "hantar" → sees disclaimer → confirms → agent calls Lambda)

---

## Need Help?

If you get stuck:
- Check API endpoint is live: `https://zc4rv28acf.execute-api.ap-southeast-2.amazonaws.com/prod`
- Test locally: `python test-live-api-v2.py`
- Check Lambda logs: AWS Console → Lambda → etanya-lambda → CloudWatch Logs
- Verify test values match environment variables in Lambda
