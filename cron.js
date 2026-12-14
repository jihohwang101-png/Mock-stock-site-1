const https = require("https");

const SERVER_URL = process.env.SERVER_URL;
const CRON_SECRET = process.env.CRON_SECRET;

if (!SERVER_URL || !CRON_SECRET) {
  console.error("SERVER_URL or CRON_SECRET is missing.");
  process.exit(1);
}

const url = new URL("/api/ai/run", SERVER_URL);

const req = https.request(
  url,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${CRON_SECRET}`,
      "Content-Type": "application/json"
    },
    timeout: 30000
  },
  (res) => {
    let body = "";
    res.on("data", chunk => body += chunk);
    res.on("end", () => {
      console.log("HTTP status:", res.statusCode);
      console.log("Response:", body);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        process.exitCode = 1;
      }
    });
  }
);

req.on("timeout", () => {
  console.error("Request timed out.");
  req.destroy();
  process.exitCode = 1;
});

req.on("error", error => {
  console.error("Request failed:", error.message);
  process.exitCode = 1;
});

req.end();
