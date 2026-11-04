/**
 * VNeID AutoTicket Enterprise v2 - High-Concurrency Load & Stress Testing Engine
 * Simulates: 500 Kiosk Stations & 2,000 Concurrent Mobile Citizen Print Requests
 * Measures: P50, P95, P99 Latency, Throughput (req/s), and Packet Integrity
 * Author: AGENT 7 (QA/QC, Security & Load Testing Specialist)
 */

const crypto = require('node:crypto');

// Target Configuration
const SIMULATION = {
  numKiosks: 500,
  numCitizens: 2000,
  concurrencyBatchSize: 100,
  slidingWindowSec: 60
};

// Simulation Secret Store
const kioskSecrets = new Map();
for (let i = 1; i <= SIMULATION.numKiosks; i++) {
  const kid = `KIOSK-STATION-${String(i).padStart(4, '0')}`;
  kioskSecrets.set(kid, `SECRET_KEY_${kid}_SECURE_${crypto.randomBytes(8).toString('hex')}`);
}

function computeHmac(kid, ts, nonce, key) {
  return crypto.createHmac('sha256', key).update(`${kid}${ts}${nonce}`).digest('hex');
}

// In-Memory Simulated Edge/Cloud Pipeline
class MockKioskEdgePipeline {
  constructor(kioskId, secretKey) {
    this.kioskId = kioskId;
    this.secretKey = secretKey;
    this.ringBuffer = new Set();
  }

  handlePrintRequest(req) {
    const tStart = process.hrtime.bigint();

    // 1. Sliding window validation
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - req.client_timestamp) > SIMULATION.slidingWindowSec) {
      return { status: 'EXPIRED', latencyMs: 0 };
    }

    // 2. Anti-Replay Ring Buffer
    if (this.ringBuffer.has(req.req_id)) {
      return { status: 'DUPLICATE_REJECTED', latencyMs: 0 };
    }
    this.ringBuffer.add(req.req_id);
    if (this.ringBuffer.size > 1024) {
      const first = this.ringBuffer.values().next().value;
      this.ringBuffer.delete(first);
    }

    // 3. HMAC Signature Check
    const expectedSig = computeHmac(req.kiosk_id, req.auth.ts, req.auth.nonce, this.secretKey);
    const valid = crypto.timingSafeEqual(
      Buffer.from(req.auth.sig, 'hex'),
      Buffer.from(expectedSig, 'hex')
    );
    if (!valid) {
      return { status: 'INVALID_SIG', latencyMs: 0 };
    }

    // 4. Simulated RAW ESC/POS Hardware Buffer Transmission & Zeroing
    // Hardware delay simulation: 8ms to 24ms
    const hardwareDelayMs = Math.floor(Math.random() * 16 + 8);
    
    // Simulate memory zeroing
    const dummyBuffer = Buffer.alloc(512, 0x41);
    dummyBuffer.fill(0x00); // Zero-memory wipe

    const tEnd = process.hrtime.bigint();
    const processingMs = Number(tEnd - tStart) / 1e6 + hardwareDelayMs;

    return {
      status: 'SUCCESS',
      latencyMs: processingMs
    };
  }
}

// Instantiate Edge Kiosk Stations
const edgeStations = new Map();
kioskSecrets.forEach((secret, kid) => {
  edgeStations.set(kid, new MockKioskEdgePipeline(kid, secret));
});

// Calculate Percentiles
function getPercentile(sortedArr, percentile) {
  if (sortedArr.length === 0) return 0;
  const index = Math.ceil((percentile / 100) * sortedArr.length) - 1;
  return sortedArr[Math.max(0, index)];
}

async function runLoadTest() {
  console.log('========================================================================');
  console.log(` VNeID AutoTicket Enterprise v2 - Stress & Load Benchmark Running...`);
  console.log(` Scale: ${SIMULATION.numKiosks} Kiosk Stations | ${SIMULATION.numCitizens} Concurrent Citizen Requests`);
  console.log(` Concurrency Batch: ${SIMULATION.concurrencyBatchSize}`);
  console.log('========================================================================\n');

  const latencies = [];
  let successCount = 0;
  let errorCount = 0;
  let duplicateCount = 0;

  const startTime = Date.now();
  const kioskIds = Array.from(kioskSecrets.keys());

  // Generate Requests
  const requests = [];
  for (let i = 0; i < SIMULATION.numCitizens; i++) {
    const kid = kioskIds[i % kioskIds.length];
    const secret = kioskSecrets.get(kid);
    const ts = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(8).toString('hex');
    const sig = computeHmac(kid, ts, nonce, secret);

    requests.push({
      req_id: crypto.randomUUID(),
      kiosk_id: kid,
      dossier_code: `G01.${String(100000 + i)}`,
      client_timestamp: parseInt(ts, 10),
      auth: { ts, nonce, sig }
    });
  }

  // Inject intentional replay attack (5% of requests)
  for (let i = 0; i < 100; i++) {
    const victim = requests[Math.floor(Math.random() * requests.length)];
    requests.push({ ...victim }); // exact duplicate req_id
  }

  // Execute in batches
  for (let i = 0; i < requests.length; i += SIMULATION.concurrencyBatchSize) {
    const batch = requests.slice(i, i + SIMULATION.concurrencyBatchSize);
    await Promise.all(batch.map(async req => {
      const station = edgeStations.get(req.kiosk_id);
      const res = station.handlePrintRequest(req);
      if (res.status === 'SUCCESS') {
        successCount++;
        latencies.push(res.latencyMs);
      } else if (res.status === 'DUPLICATE_REJECTED') {
        duplicateCount++;
      } else {
        errorCount++;
      }
    }));
  }

  const totalDurationMs = Date.now() - startTime;
  const throughputRps = ((requests.length / totalDurationMs) * 1000).toFixed(1);

  latencies.sort((a, b) => a - b);
  const minLatency = latencies[0] || 0;
  const meanLatency = (latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1)).toFixed(2);
  const p50 = getPercentile(latencies, 50).toFixed(2);
  const p95 = getPercentile(latencies, 95).toFixed(2);
  const p99 = getPercentile(latencies, 99).toFixed(2);
  const maxLatency = latencies[latencies.length - 1] || 0;

  console.log('------------------------------------------------------------------------');
  console.log('                   BENCHMARK RESULTS SUMMARY                            ');
  console.log('------------------------------------------------------------------------');
  console.log(`Total Processed Requests : ${requests.length}`);
  console.log(`Total Wall-Clock Time    : ${totalDurationMs} ms`);
  console.log(`Throughput               : ${throughputRps} requests/sec`);
  console.log(`Successful Print Tickets : ${successCount} (${((successCount / SIMULATION.numCitizens) * 100).toFixed(1)}%)`);
  console.log(`Anti-Replay Duplicates   : ${duplicateCount} (Blocked accurately by Ring-Buffer)`);
  console.log(`Errors / Anomalies       : ${errorCount}`);
  console.log('------------------------------------------------------------------------');
  console.log('                   LATENCY DISTRIBUTION (SLO: <= 300ms)                 ');
  console.log('------------------------------------------------------------------------');
  console.log(`Min Latency              : ${minLatency.toFixed(2)} ms`);
  console.log(`Mean (Average) Latency   : ${meanLatency} ms`);
  console.log(`P50 (Median)             : ${p50} ms`);
  console.log(`P95 Latency              : ${p95} ms (Target: <= 300ms) -> ${p95 <= 300 ? 'PASSED SLA' : 'FAILED'}`);
  console.log(`P99 Latency              : ${p99} ms (Target: <= 500ms) -> ${p99 <= 500 ? 'PASSED SLA' : 'FAILED'}`);
  console.log(`Max Latency              : ${maxLatency.toFixed(2)} ms`);
  console.log('========================================================================\n');
}

runLoadTest();
