/**
 * VNeID AutoTicket Enterprise v2 - Security & Cryptographic Engine
 * Enforces: HMAC-SHA256 Token Signature Verification,
 * Sliding Window Time Drift Protection, and Nonce Ring-Buffer Anti-Replay Idempotency Filter.
 * Author: AGENT 4 (Software Architect & Security Lead)
 */

using System;
using System.Security.Cryptography;
using System.Text;

namespace VNeID.KioskAgent
{
    public class SecurityValidator
    {
        private readonly string _secretKey;
        private readonly int _slidingWindowSec;
        private readonly string[] _nonceRingBuffer;
        private readonly object _ringBufferLock = new object();
        private int _ringBufferIndex = 0;

        public SecurityValidator(string secretKey, int slidingWindowSec = 60, int ringBufferSize = 1024)
        {
            _secretKey = secretKey;
            _slidingWindowSec = slidingWindowSec;
            _nonceRingBuffer = new string[ringBufferSize];
        }

        /// <summary>
        /// Validates HMAC-SHA256 signature for incoming QR tokens or request auth
        /// </summary>
        public bool ValidateHmac(string kid, string ts, string nonce, string signature)
        {
            if (string.IsNullOrWhiteSpace(kid) || string.IsNullOrWhiteSpace(ts) ||
                string.IsNullOrWhiteSpace(nonce) || string.IsNullOrWhiteSpace(signature))
            {
                return false;
            }

            try
            {
                string payload = $"{kid}{ts}{nonce}";
                byte[] keyBytes = Encoding.UTF8.GetBytes(_secretKey);
                byte[] payloadBytes = Encoding.UTF8.GetBytes(payload);

                using var hmac = new HMACSHA256(keyBytes);
                byte[] hash = hmac.ComputeHash(payloadBytes);
                string expectedSignature = Convert.ToHexString(hash).ToLowerInvariant();

                // Constant-time comparison to prevent timing attacks
                return CryptographicOperations.FixedTimeEquals(
                    Encoding.ASCII.GetBytes(signature.ToLowerInvariant()),
                    Encoding.ASCII.GetBytes(expectedSignature)
                );
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// Enforces Sliding Window check on client timestamp (prevents delayed replay)
        /// </summary>
        public bool ValidateSlidingWindow(long clientTimestampUnixSec)
        {
            long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            long diff = Math.Abs(now - clientTimestampUnixSec);
            return diff <= _slidingWindowSec;
        }

        /// <summary>
        /// Checks and registers request ID in a thread-safe Ring-Buffer to prevent duplicate/replay executions
        /// Returns TRUE if fresh; FALSE if duplicate was detected.
        /// </summary>
        public bool CheckAndRegisterNonce(string reqId)
        {
            if (string.IsNullOrWhiteSpace(reqId)) return false;

            lock (_ringBufferLock)
            {
                // Scan buffer for existence
                for (int i = 0; i < _nonceRingBuffer.Length; i++)
                {
                    if (_nonceRingBuffer[i] == reqId)
                    {
                        return false; // Replay detected!
                    }
                }

                // Register in next ring slot
                _nonceRingBuffer[_ringBufferIndex] = reqId;
                _ringBufferIndex = (_ringBufferIndex + 1) % _nonceRingBuffer.Length;
                return true;
            }
        }
    }
}
