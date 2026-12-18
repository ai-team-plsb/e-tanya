import json
import os
import boto3
from difflib import SequenceMatcher
from datetime import datetime, timezone, timedelta
import uuid
import base64
import re

MYT = timezone(timedelta(hours=8))

qs = boto3.client("quicksight", region_name="ap-southeast-2")
s3 = boto3.client("s3", region_name="ap-southeast-2")

CORS = {
    "Access-Control-Allow-Origin": os.environ.get("ALLOWED_DOMAIN", "*"),
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
}

# MP Database
MP_DATABASE = {
    "ganabatirau.veraman@parlimen.gov.my": {
        "name": "YB Tuan Ganabatirau a/l Veraman",
        "constituency": "P110 Klang",
        "mpId": "mp001"
    },
    "rodziah.ismail@parlimen.gov.my": {
        "name": "YB Puan Hajah Rodziah binti Ismail",
        "constituency": "P099 Ampang",
        "mpId": "mp002"
    },
    "azli.yusof@parlimen.gov.my": {
        "name": "YB Tuan Haji Azli bin Yusof",
        "constituency": "P108 Shah Alam",
        "mpId": "mp003"
    }
}

# Valid credentials (3 MP demo; slot tanpa nama pengguna diabaikan)
VALID_CREDENTIALS = {
    os.environ[f"DEMO{n}_USERNAME"].lower(): os.environ.get(f"DEMO{n}_PASSWORD", "")
    for n in (1, 2, 3)
    if os.environ.get(f"DEMO{n}_USERNAME")
}

BUCKET_NAME = os.environ.get("QUESTIONS_BUCKET", "etanya-questions-prod")
SIMILARITY_THRESHOLD = 0.90


def resp(code, body):
    return {
        "statusCode": code,
        "headers": {"Content-Type": "application/json", **CORS},
        "body": json.dumps(body)
    }


def load_questions_from_s3():
    """Load existing questions from S3."""
    try:
        response = s3.get_object(Bucket=BUCKET_NAME, Key="questions.json")
        content = response["Body"].read().decode("utf-8")
        return json.loads(content)
    except s3.exceptions.NoSuchKey:
        return []
    except Exception as e:
        print(f"Error loading questions from S3: {str(e)}")
        return []


def _strip_asker(text):
    """Buang nama dan kawasan Ahli ("... [Kawasan] minta MENTERI") supaya soalan yang sama
    daripada Ahli berbeza tetap dikesan sebagai pendua."""
    text = " ".join(str(text or "").lower().split())
    marker = " minta "
    pos = text.find(marker)
    if 0 <= pos < 120:
        text = text[pos + 1:]
    return text


def calculate_similarity(text1, text2):
    """Calculate similarity ratio between two texts using SequenceMatcher."""
    return SequenceMatcher(None, _strip_asker(text1), _strip_asker(text2)).ratio()


def find_duplicate(question_text, existing_questions):
    """Find if question matches existing ones (threshold: 90%)."""
    for existing in existing_questions:
        similarity = calculate_similarity(question_text, existing.get("question", ""))
        if similarity >= SIMILARITY_THRESHOLD:
            return {
                "isDuplicate": True,
                "similarity": round(similarity * 100, 2),
                "matchedQuestion": existing.get("question"),
                "matchedMpName": existing.get("mpName"),
                "matchedMpId": existing.get("mpId")
            }
    return {"isDuplicate": False}


def save_question_to_s3(question_data, existing_questions):
    """Save new question to S3."""
    try:
        question_data["id"] = str(uuid.uuid4())
        question_data["timestamp"] = datetime.utcnow().isoformat()
        now_myt = datetime.now(MYT)
        question_data["dateMYT"] = now_myt.strftime("%Y-%m-%d")      # tarikh hantar, waktu Malaysia
        question_data["timeMYT"] = now_myt.strftime("%H:%M")
        
        existing_questions.append(question_data)
        
        s3.put_object(
            Bucket=BUCKET_NAME,
            Key="questions.json",
            Body=json.dumps(existing_questions, indent=2)
        )
        return True
    except Exception as e:
        print(f"Error saving question to S3: {str(e)}")
        return False


def handle_login(body, username, password):
    """Handle login action."""
    mp_data = MP_DATABASE.get(username)
    if not mp_data:
        return resp(401, {"error": "MP tidak dijumpai dalam sistem"})

    try:
        r = qs.generate_embed_url_for_registered_user(
            AwsAccountId=os.environ["AWS_ACCOUNT_ID"],
            UserArn=os.environ["QUICK_USER_ARN"],
            SessionLifetimeInMinutes=180,
            AllowedDomains=[os.environ["ALLOWED_DOMAIN"]],
            ExperienceConfiguration={"QuickChat": {}},
        )

        return resp(200, {
            "url": r["EmbedUrl"],
            "mpName": mp_data["name"],
            "constituency": mp_data["constituency"],
            "mpId": mp_data["mpId"]
        })
    except Exception as e:
        return resp(500, {"error": str(e)})


def handle_submit_question(body, username, mp_data):
    """Handle question submission with duplicate detection."""
    question_text = body.get("question", "").strip()
    question_type = body.get("type", "lisan")  # lisan or bertulis
    
    if not question_text:
        return resp(400, {
            "error": "Soalan tidak boleh kosong",
            "errorMalay": "Soalan tidak boleh kosong"
        })
    
    # Load existing questions
    existing_questions = load_questions_from_s3()
    
    # Check for duplicates
    duplicate_check = find_duplicate(question_text, existing_questions)
    
    if duplicate_check["isDuplicate"]:
        return resp(200, {
            "success": False,
            "warning": "Soalan ini serupa dengan soalan yang telah dikemukakan sebelumnya",
            "warningEnglish": "This question is similar to a previously submitted question",
            "similarity": duplicate_check["similarity"],
            "matchedQuestion": duplicate_check["matchedQuestion"],
            "matchedMpName": duplicate_check["matchedMpName"],
            "matchedMpId": duplicate_check["matchedMpId"]
        })
    
    # No duplicate, save the question
    question_data = {
        "mpId": mp_data["mpId"],
        "mpName": mp_data["name"],
        "mpEmail": username,
        "question": question_text,
        "type": question_type
    }
    
    if save_question_to_s3(question_data, existing_questions):
        return resp(200, {
            "success": True,
            "message": "Soalan telah disimpan dengan berjaya",
            "messageEnglish": "Question has been saved successfully",
            "questionId": question_data["id"]
        })
    else:
        return resp(500, {
            "error": "Gagal menyimpan soalan",
            "errorEnglish": "Failed to save question"
        })


def _result(status, success, message, dup=None, question_id=""):
    dup = dup or {}
    return {
        "status": status,
        "success": success,
        "similarity": dup.get("similarity", 0),
        "matchedMpName": dup.get("matchedMpName") or "",
        "matchedQuestion": dup.get("matchedQuestion") or "",
        "questionId": question_id,
        "message": message,
    }


def evaluate_question(args, save):
    """Duplicate check shared by the REST route and the MCP tools.
    save=False only checks. save=True checks, then records the question if unique."""
    question_text = str(args.get("question") or "").strip()
    if not question_text:
        return _result("error", False, "Soalan tidak boleh kosong.")

    existing_questions = load_questions_from_s3()
    dup = find_duplicate(question_text, existing_questions)
    force = str(args.get("forceSubmit", "false")).strip().lower() == "true"

    if dup["isDuplicate"] and not (save and force):
        return _result("duplicate", False,
                       f"Soalan ini {dup['similarity']}% sama dengan soalan yang telah dikemukakan oleh "
                       f"{dup['matchedMpName']}: \"{dup['matchedQuestion']}\". Soalan belum disimpan.",
                       dup)

    if not save:
        return _result("unique", True, "Tiada soalan serupa (90% atau lebih) dalam sistem.")

    question_data = {
        "mpId": "",
        "mpName": str(args.get("mpName") or "").strip() or "Ahli Parlimen",
        "constituency": str(args.get("constituency") or "").strip(),
        "question": question_text,
        "type": str(args.get("questionType") or "lisan").strip().lower(),
        "source": "quick-agent",
    }
    if not save_question_to_s3(question_data, existing_questions):
        return _result("error", False, "Gagal menyimpan soalan.")
    return _result("saved", True, "Soalan telah direkodkan dalam sistem e-Tanya.",
                   question_id=question_data["id"])


def _norm_name(s):
    """Nama MP sebagai ID: huruf kecil, tanpa gelaran YB/Tuan/Puan/Dato' dan tanda baca."""
    s = re.sub(r"[^a-z0-9/ ]", " ", str(s or "").lower())
    s = re.sub(r"\b(yb|yang berhormat|tuan|puan|hajah|haji|dato|datuk|datin|seri|sri|dr|ir)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _q_date(q):
    """Tarikh hantar (waktu Malaysia). Rekod lama tanpa dateMYT dikira daripada timestamp UTC."""
    if q.get("dateMYT"):
        return q["dateMYT"]
    try:
        return (datetime.fromisoformat(q["timestamp"]).replace(tzinfo=timezone.utc).astimezone(MYT)
                .strftime("%Y-%m-%d"))
    except Exception:
        return ""


COGNITO_POOL_ID = os.environ.get("COGNITO_POOL_ID", "")
_cognito = None


def get_profile(args):
    """Kenal pasti MP daripada e-mel atau nama pengguna Quick (cth. mpb7051d@etanya.invalid
    atau etanya-mp-quick-identity/etanya-mpb7051d). Pulangkan nama dan kawasan daripada Cognito."""
    global _cognito
    raw = " ".join(str(args.get(k) or "") for k in ("identity", "email", "userName")).lower()
    m = re.search(r"(?:etanya-)?(mp[0-9a-z]{3,})(?:@etanya\.invalid)?", raw)
    mp_id = m.group(1) if m else ""
    if not mp_id or not COGNITO_POOL_ID:
        return {"status": "not_found", "message": "Profil tidak dijumpai. Minta YB nyatakan nama dan kawasan."}
    _cognito = _cognito or boto3.client("cognito-idp", region_name="ap-southeast-2")
    token = None
    while True:
        kw = {"UserPoolId": COGNITO_POOL_ID, "Limit": 60}
        if token:
            kw["PaginationToken"] = token
        page = _cognito.list_users(**kw)
        for u in page.get("Users", []):
            a = {x["Name"]: x["Value"] for x in u.get("Attributes", [])}
            if a.get("custom:mp_id", "").lower() == mp_id:
                name, seat = a.get("custom:mp_name", ""), a.get("custom:constituency", "")
                return {"status": "ok", "mpName": name, "constituency": seat, "mpId": mp_id,
                        "message": f"Pengguna ini ialah {name}, kawasan {seat}. Jangan tanya nama atau kawasan lagi."}
        token = page.get("PaginationToken")
        if not token:
            break
    return {"status": "not_found", "message": "Profil tidak dijumpai. Minta YB nyatakan nama dan kawasan."}


def list_my_questions(args):
    """Senarai soalan yang dihantar oleh SATU MP, ikut julat tarikh (YYYY-MM-DD, waktu Malaysia)."""
    who = _norm_name(args.get("mpName"))
    if not who:
        return {"status": "error", "count": 0, "questions": [], "message": "Nama Ahli Parlimen diperlukan."}
    today = datetime.now(MYT).strftime("%Y-%m-%d")
    d_from = str(args.get("dateFrom") or "0000-01-01").strip()[:10]
    d_to = str(args.get("dateTo") or today).strip()[:10]
    rows = []
    for q in load_questions_from_s3():
        if _norm_name(q.get("mpName")) != who:
            continue
        d = _q_date(q)
        if d and d_from <= d <= d_to:
            rows.append({"date": d, "time": q.get("timeMYT", ""), "type": q.get("type", ""),
                         "question": q.get("question", ""), "questionId": q.get("id", "")})
    rows.sort(key=lambda r: (r["date"], r["time"]), reverse=True)
    if rows:
        msg = f"{len(rows)} soalan dijumpai dari {d_from} hingga {d_to} (hari ini {today})."
    else:
        msg = f"Tiada soalan direkodkan bagi tempoh {d_from} hingga {d_to} (hari ini {today})."
    return {"status": "ok", "count": len(rows), "dateFrom": d_from, "dateTo": d_to, "today": today,
            "questions": rows, "message": msg}


def handle_agent_submit(body):
    """REST route POST /submit-question (OpenAPI action)."""
    result = evaluate_question(body, save=True)
    if result["status"] == "error":
        code = 400 if not str(body.get("question") or "").strip() else 500
    else:
        code = 200
    return resp(code, result)


# ---------------- MCP server (Streamable HTTP, stateless, JSON responses) ----------------

MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]

MCP_TOOLS = [
    {
        "name": "checkQuestion",
        "title": "Semak pertindihan soalan",
        "description": ("Semak sama ada draf soalan Parlimen 90 peratus atau lebih serupa dengan soalan yang "
                        "telah dikemukakan oleh mana-mana Ahli Parlimen. Tidak menyimpan apa-apa. Panggil "
                        "sebaik sahaja draf soalan siap. status duplicate bermaksud soalan serupa telah wujud "
                        "(lihat matchedMpName dan matchedQuestion). status unique bermaksud tiada pertindihan."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "question": {"type": "string", "description": "Teks penuh draf soalan Parlimen."},
            },
            "required": ["question"],
        },
        "annotations": {"title": "Semak pertindihan soalan", "readOnlyHint": True,
                        "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "submitQuestion",
        "title": "Hantar soalan Parlimen",
        "description": ("Rekod soalan Parlimen dalam sistem e-Tanya selepas Ahli bersetuju menghantar. Menyemak "
                        "pertindihan dahulu: jika soalan 90 peratus atau lebih serupa dengan soalan sedia ada, "
                        "soalan tidak disimpan dan status ialah duplicate. status saved bermaksud soalan telah "
                        "direkodkan."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "question": {"type": "string", "description": "Teks penuh soalan Parlimen."},
                "mpName": {"type": "string", "description": "Nama penuh Ahli Parlimen daripada konteks log masuk."},
                "constituency": {"type": "string", "description": "Kawasan Parlimen Ahli daripada konteks log masuk."},
                "questionType": {"type": "string", "enum": ["lisan", "bertulis"], "description": "Jenis soalan."},
                "forceSubmit": {"type": "boolean",
                                "description": "true hanya jika Ahli jelas mahu tetap menghantar walaupun soalan serupa telah wujud."},
            },
            "required": ["question", "mpName"],
        },
        "annotations": {"title": "Hantar soalan Parlimen", "readOnlyHint": False,
                        "destructiveHint": False, "idempotentHint": False, "openWorldHint": False},
    },
    {
        "name": "getProfile",
        "title": "Kenal pasti Ahli Parlimen",
        "description": ("Panggil pada permulaan SETIAP perbualan baharu, sebelum menjawab. Beri e-mel atau nama "
                        "pengguna Quick bagi pengguna semasa (contoh mpb7051d@etanya.invalid). Memulangkan nama "
                        "penuh dan kawasan Parlimen Ahli. Jika status ok, guna maklumat itu dan jangan tanya "
                        "nama atau kawasan Ahli."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "identity": {"type": "string", "description": "E-mel atau nama pengguna Quick pengguna semasa."},
            },
            "required": ["identity"],
        },
        "annotations": {"title": "Kenal pasti Ahli Parlimen", "readOnlyHint": True,
                        "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "listMyQuestions",
        "title": "Senarai soalan yang telah dihantar",
        "description": ("Senaraikan soalan yang telah dihantar oleh Ahli Parlimen yang sedang log masuk, ikut "
                        "tarikh hantar (waktu Malaysia). Guna apabila Ahli bertanya soalan apa yang dihantar "
                        "pada tarikh tertentu, semalam, minggu lepas dan sebagainya. Tukar tarikh relatif "
                        "kepada YYYY-MM-DD berdasarkan medan 'today' dalam jawapan atau tarikh semasa. "
                        "Untuk satu hari, beri dateFrom dan dateTo yang sama."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "mpName": {"type": "string", "description": "Nama penuh Ahli Parlimen daripada konteks log masuk."},
                "dateFrom": {"type": "string", "description": "Tarikh mula, YYYY-MM-DD (waktu Malaysia)."},
                "dateTo": {"type": "string", "description": "Tarikh akhir, YYYY-MM-DD (waktu Malaysia)."},
            },
            "required": ["mpName"],
        },
        "annotations": {"title": "Senarai soalan yang telah dihantar", "readOnlyHint": True,
                        "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
    },
]


def _mcp_http(status, payload=None):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": "" if payload is None else json.dumps(payload, ensure_ascii=False),
    }


def _mcp_dispatch(msg):
    """Handle one JSON-RPC message. Returns a reply, or None for notifications."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    if "method" not in msg or "id" not in msg:
        return None
    mid, method, params = msg["id"], msg["method"], msg.get("params") or {}
    print(json.dumps({"mcp_method": method}))
    try:
        if method == "initialize":
            requested = params.get("protocolVersion")
            result = {
                "protocolVersion": requested if requested in MCP_PROTOCOL_VERSIONS else MCP_PROTOCOL_VERSIONS[0],
                "capabilities": {"tools": {"listChanged": True}},
                "serverInfo": {"name": "etanya-soalan", "version": "1.1.0"},
                "instructions": "Alat untuk menyemak pertindihan dan menghantar soalan Parlimen e-Tanya.",
            }
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": MCP_TOOLS}
        elif method == "tools/call":
            name = params.get("name")
            if name == "getProfile":
                data = get_profile(params.get("arguments") or {})
                print(json.dumps({"mcp_tool": name, "status": data["status"],
                                  "identity": str((params.get("arguments") or {}).get("identity", ""))[:80]}))
                return {"jsonrpc": "2.0", "id": mid, "result": {
                    "content": [{"type": "text", "text": data["message"] + "\n" + json.dumps(data, ensure_ascii=False)}],
                    "structuredContent": data, "isError": False}}
            if name == "listMyQuestions":
                data = list_my_questions(params.get("arguments") or {})
                print(json.dumps({"mcp_tool": name, "status": data["status"], "count": data["count"]}))
                return {"jsonrpc": "2.0", "id": mid, "result": {
                    "content": [{"type": "text", "text": data["message"] + "\n" + json.dumps(data, ensure_ascii=False)}],
                    "structuredContent": data,
                    "isError": data["status"] == "error",
                }}
            if name not in ("checkQuestion", "submitQuestion"):
                return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": f"Unknown tool: {name}"}}
            data = evaluate_question(params.get("arguments") or {}, save=(name == "submitQuestion"))
            print(json.dumps({"mcp_tool": name, "status": data["status"], "similarity": data["similarity"],
                              "matchedMpName": data["matchedMpName"]}, ensure_ascii=False))
            result = {
                "content": [{"type": "text", "text": data["message"] + "\n" + json.dumps(data, ensure_ascii=False)}],
                "structuredContent": data,
                "isError": data["status"] == "error",
            }
        else:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"Method not found: {method}"}}
        return {"jsonrpc": "2.0", "id": mid, "result": result}
    except Exception as e:
        print(f"MCP error: {e}")
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": "Internal error"}}


def handle_mcp(event, method):
    if method != "POST":
        return {"statusCode": 405, "headers": {"Allow": "POST"}, "body": ""}
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")
    try:
        msg = json.loads(raw)
    except Exception:
        return _mcp_http(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
    if isinstance(msg, list):
        replies = [r for r in (_mcp_dispatch(m) for m in msg) if r is not None]
        return _mcp_http(200, replies) if replies else _mcp_http(202)
    reply = _mcp_dispatch(msg)
    return _mcp_http(200, reply) if reply is not None else _mcp_http(202)


def lambda_handler(event, context):
    """Main Lambda handler."""
    method = (event.get("httpMethod")
              or event.get("requestContext", {}).get("http", {}).get("method", "POST"))
    if (event.get("path") or event.get("rawPath") or "/").rstrip("/").endswith("/mcp"):
        return handle_mcp(event, method)
    if method == "OPTIONS":
        return resp(200, {})

    try:
        raw_body = event.get("body") or "{}"
        if event.get("isBase64Encoded"):
            import base64
            raw_body = base64.b64decode(raw_body).decode("utf-8")
        body = json.loads(raw_body)
    except Exception:
        return resp(400, {"error": "Permintaan tidak sah / Bad request"})

    path = event.get("path") or event.get("rawPath") or "/"
    if path.rstrip("/").endswith("/submit-question"):
        return handle_agent_submit(body)

    username = body.get("username", "").lower()
    password = body.get("password", "")

    # Check credentials
    if username not in VALID_CREDENTIALS or VALID_CREDENTIALS[username] != password:
        return resp(401, {"error": "Nama pengguna atau kata laluan salah"})

    # Get MP data
    mp_data = MP_DATABASE.get(username)
    if not mp_data:
        return resp(401, {"error": "MP tidak dijumpai dalam sistem"})

    # Determine action
    action = body.get("action", "login")

    if action == "submit-question":
        return handle_submit_question(body, username, mp_data)
    else:  # default to login
        return handle_login(body, username, password)
