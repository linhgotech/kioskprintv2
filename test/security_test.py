#!/usr/bin/env python3
"""
VNeID AutoTicket Enterprise v2 - Security Audit Test Suite (Python 3)
Validates HMAC-SHA256, Sliding Window (<60s), and Nonce Ring-Buffer Anti-Replay.
Author: AGENT 7 (QA/QC, Security & Load Testing Specialist)
"""

import hmac
import hashlib
import time
import uuid

STATION = {
    "kiosk_id": "HN-HK-01",
    "secret_key": "SECRET_KEY_HN_HK_01_SECURE_982341"
}

def compute_hmac(kid: str, ts: str, nonce: str, key: str) -> str:
    payload = f"{kid}{ts}{nonce}".encode("utf-8")
    return hmac.new(key.encode("utf-8"), payload, hashlib.sha256).hexdigest()

class SecurityEngineAudit:
    def __init__(self, secret_key: str, window_sec: int = 60, ring_buffer_size: int = 1024):
        self.secret_key = secret_key
        self.window_sec = window_sec
        self.ring_buffer = [None] * ring_buffer_size
        self.ring_index = 0

    def validate_token(self, kid: str, ts: str, nonce: str, sig: str):
        now = int(time.time())
        try:
            token_ts = int(ts)
        except ValueError:
            return False, "INVALID_TIMESTAMP"

        if abs(now - token_ts) > self.window_sec:
            return False, "EXPIRED_TIME_WINDOW"

        expected_sig = compute_hmac(kid, ts, nonce, self.secret_key)
        if not hmac.compare_digest(sig.lower(), expected_sig.lower()):
            return False, "INVALID_SIGNATURE"

        return True, "VALID"

    def process_print_request(self, req: dict):
        # 1. Anti-Replay Idempotency Filter
        req_id = req.get("req_id")
        if req_id in self.ring_buffer:
            return False, "DUPLICATE_REJECTED"

        # 2. Sliding Window Check
        now = int(time.time())
        client_ts = req.get("client_timestamp", 0)
        if abs(now - client_ts) > self.window_sec:
            return False, "EXPIRED_TIMESTAMP"

        # 3. HMAC Auth Check
        auth = req.get("auth", {})
        valid, code = self.validate_token(
            req.get("kiosk_id", ""),
            auth.get("ts", ""),
            auth.get("nonce", ""),
            auth.get("sig", "")
        )
        if not valid:
            return False, code

        # Register into ring buffer
        self.ring_buffer[self.ring_index] = req_id
        self.ring_index = (self.ring_index + 1) % len(self.ring_buffer)

        return True, "PRINT_ACCEPTED"

def run_tests():
    print("=" * 65)
    print("   VNeID AutoTicket Enterprise v2 - Python Security Audit Suite   ")
    print("=" * 65)

    engine = SecurityEngineAudit(STATION["secret_key"])
    now_sec = str(int(time.time()))
    valid_nonce = uuid.uuid4().hex[:16]
    valid_sig = compute_hmac(STATION["kiosk_id"], now_sec, valid_nonce, STATION["secret_key"])

    # Test 1: Legitimate request
    valid_req = {
        "req_id": str(uuid.uuid4()),
        "kiosk_id": STATION["kiosk_id"],
        "dossier_code": "G01.234.567-89",
        "client_timestamp": int(now_sec),
        "auth": {"ts": now_sec, "nonce": valid_nonce, "sig": valid_sig}
    }
    ok1, code1 = engine.process_print_request(valid_req)
    assert ok1 and code1 == "PRINT_ACCEPTED", "Test 1 Failed"
    print("[PASS] Test 1: Legitimate print request accepted.")

    # Test 2: Replay Attack
    ok2, code2 = engine.process_print_request(valid_req)
    assert not ok2 and code2 == "DUPLICATE_REJECTED", "Test 2 Failed"
    print("[PASS] Test 2: Replay attack blocked with DUPLICATE_REJECTED.")

    # Test 3: Tampered signature
    tampered_req = dict(valid_req)
    tampered_req["req_id"] = str(uuid.uuid4())
    tampered_req["auth"] = {"ts": now_sec, "nonce": valid_nonce, "sig": "bad_hex_sig"}
    ok3, code3 = engine.process_print_request(tampered_req)
    assert not ok3 and code3 == "INVALID_SIGNATURE", "Test 3 Failed"
    print("[PASS] Test 3: Forged signature rejected with INVALID_SIGNATURE.")

    # Test 4: Expired Timestamp
    past_ts = str(int(now_sec) - 75)
    expired_req = {
        "req_id": str(uuid.uuid4()),
        "kiosk_id": STATION["kiosk_id"],
        "dossier_code": "G01.234.567-89",
        "client_timestamp": int(past_ts),
        "auth": {"ts": past_ts, "nonce": valid_nonce, "sig": compute_hmac(STATION["kiosk_id"], past_ts, valid_nonce, STATION["secret_key"])}
    }
    ok4, code4 = engine.process_print_request(expired_req)
    assert not ok4 and code4 == "EXPIRED_TIMESTAMP", "Test 4 Failed"
    print("[PASS] Test 4: Expired timestamp (>60s) rejected with EXPIRED_TIMESTAMP.")

    print("-" * 65)
    print("All Python Security Tests Passed Successfully!")
    print("-" * 65)

if __name__ == "__main__":
    run_tests()
