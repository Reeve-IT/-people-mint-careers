const { escapeHtml, setCors, getMailConfig, sendEmail } = require("./_mailer");

const MAX_BODY_BYTES = 64 * 1024; // 64 KB cap for JSON enquiry payload
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
      return resolve(req.body);
    }

    const parseRaw = (raw) => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        const err = new Error("Invalid JSON request body.");
        err.statusCode = 400;
        reject(err);
      }
    };

    if (Buffer.isBuffer(req.body)) {
      return parseRaw(req.body.toString("utf8"));
    }
    if (typeof req.body === "string") {
      return parseRaw(req.body);
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error("Request body is too large.");
        err.statusCode = 413;
        return reject(err);
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      parseRaw(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", () => {
      if (settled) return;
      settled = true;
      const err = new Error("Failed while reading request body.");
      err.statusCode = 400;
      reject(err);
    });
  });
}

function validateEnquiry(body) {
  const name = String(body.name || "").trim();
  const company = String(body.company || "").trim();
  const email = String(body.email || "").trim();
  const phone = String(body.phone || "").trim();
  const model = String(body.model || "Not sure yet").trim();
  const details = String(body.details || "").trim();

  if (!name || name.length < 2 || name.length > 100) {
    return { error: "Please provide a valid name." };
  }
  if (!company || company.length > 150) {
    return { error: "Please provide a valid company name." };
  }
  if (!email || email.length > 120 || !EMAIL_RE.test(email)) {
    return { error: "Please provide a valid work email address." };
  }
  const digits = phone.replace(/\D/g, "");
  if (!phone || digits.length < 10 || digits.length > 13) {
    return { error: "Please provide a valid phone number (10–13 digits)." };
  }
  if (!details || details.length > 4000) {
    return { error: "Please share your hiring details (max 4000 characters)." };
  }

  return {
    data: {
      name,
      company,
      email,
      phone,
      model: model.slice(0, 100) || "Not sure yet",
      details,
      subject: `New People-Mint Enquiry: ${company} (${model.slice(0, 60) || "General"})`,
    },
  };
}

async function handler(req, res) {
  setCors(req, res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({ ok: false, error: "Method not allowed." });
  }

  if (!getMailConfig()) {
    console.error("Contact dispatcher misconfigured: missing SMTP_USER, SMTP_PASS, or RECEIVER_EMAIL.");
    return res.status(500).json({
      ok: false,
      error: "Email service is not configured on the server.",
    });
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch (err) {
    return res.status(err.statusCode || 400).json({
      ok: false,
      error: err.message || "Invalid submission.",
    });
  }

  const { data, error } = validateEnquiry(body);
  if (error) {
    return res.status(400).json({ ok: false, error });
  }

  const textBody = [
    "New People-Mint Employer Enquiry",
    "--------------------------------",
    `Name: ${data.name}`,
    `Company: ${data.company}`,
    `Work Email: ${data.email}`,
    `Phone: ${data.phone}`,
    `Recruitment Model: ${data.model}`,
    "",
    "Hiring Details:",
    data.details,
  ].join("\n");

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1B2438;line-height:1.5;">
      <h2 style="margin:0 0 12px;color:#0A1A33;">New People-Mint Employer Enquiry</h2>
      <table style="border-collapse:collapse;font-size:15px;">
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Name:</td><td>${escapeHtml(data.name)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Company:</td><td>${escapeHtml(data.company)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Work Email:</td><td><a href="mailto:${escapeHtml(data.email)}">${escapeHtml(data.email)}</a></td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Phone:</td><td>${escapeHtml(data.phone)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Model:</td><td>${escapeHtml(data.model)}</td></tr>
      </table>
      <div style="margin-top:14px;">
        <div style="font-weight:700;margin-bottom:4px;">Hiring Details:</div>
        <div style="white-space:pre-wrap;background:#F4F8FB;padding:12px 14px;border-radius:8px;border:1px solid #E3ECF1;">${escapeHtml(data.details)}</div>
      </div>
      <p style="margin-top:16px;font-size:13px;color:#5A6B7B;">Reply directly to this email to reach ${escapeHtml(data.name)}.</p>
    </div>
  `;

  try {
    await sendEmail({
      subject: data.subject,
      replyTo: data.email,
      text: textBody,
      html: htmlBody,
    });

    return res.status(200).json({ ok: true, message: "Enquiry submitted successfully." });
  } catch (err) {
    console.error("Failed to send enquiry email:", err && err.code ? `${err.code}: ${err.message}` : err);
    return res.status(502).json({
      ok: false,
      error: "Failed to dispatch email. Please try again later.",
    });
  }
}

module.exports = handler;