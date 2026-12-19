const Busboy = require("busboy");
const nodemailer = require("nodemailer");

const MAX_FILE_BYTES = 4.5 * 1024 * 1024; // Matches Vercel Hobby payload limit (4.5 MB)
const ALLOWED_EXT_RE = /\.(pdf|docx?)$/i;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeFilename(name) {
  const base = String(name || "cv.pdf").split(/[\\/]/).pop() || "cv.pdf";
  const cleaned = base.replace(/[\r\n\0"<>|:*?]/g, "_").trim();
  return cleaned.slice(0, 120) || "cv.pdf";
}

function normalizePhone(raw) {
  const v = String(raw || "").trim();
  if (!v || /[^0-9+\s()-]/.test(v)) return null;
  let d = v.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length !== 10 || !/^[6-9]/.test(d)) return null;
  return v;
}

function setCors(req, res) {
  const origin = req.headers.origin;
  const allowedOrigin = process.env.ALLOWED_ORIGIN || origin || "*";
  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      const err = new Error("Expected multipart/form-data request.");
      err.statusCode = 400;
      return reject(err);
    }

    let settled = false;
    const fail = (message, statusCode = 400) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: {
          files: 1,
          fileSize: MAX_FILE_BYTES,
          fields: 20,
          fieldSize: 4 * 1024,
        },
      });
    } catch (e) {
      return fail("Invalid multipart request headers.", 400);
    }

    const fields = {};
    let file = null;
    let fileTooLarge = false;
    let extraFile = false;

    busboy.on("field", (name, val) => {
      fields[name] = String(val || "").trim();
    });

    busboy.on("file", (fieldName, stream, info) => {
      if (fieldName !== "cv" && fieldName !== "attachment") {
        stream.resume();
        return;
      }
      if (file) {
        extraFile = true;
        stream.resume();
        return;
      }

      const chunks = [];
      let total = 0;

      stream.on("data", (chunk) => {
        total += chunk.length;
        if (total <= MAX_FILE_BYTES) {
          chunks.push(chunk);
        }
      });

      stream.on("limit", () => {
        fileTooLarge = true;
      });

      stream.on("end", () => {
        file = {
          filename: sanitizeFilename(info.filename),
          mimeType: info.mimeType || "application/octet-stream",
          buffer: Buffer.concat(chunks),
        };
      });

      stream.on("error", () => {
        fail("Failed while reading the uploaded CV.", 400);
      });
    });

    busboy.on("filesLimit", () => {
      extraFile = true;
    });

    busboy.on("error", () => {
      fail("Could not parse form data.", 400);
    });

    busboy.on("finish", () => {
      if (settled) return;
      if (fileTooLarge) {
        return fail("CV file is too large. Please upload a file under 4.5 MB.", 413);
      }
      if (extraFile) {
        return fail("Please upload only one CV file.", 400);
      }
      settled = true;
      resolve({ fields, file });
    });

    req.on("error", () => {
      fail("Upload stream was interrupted.", 400);
    });

    req.pipe(busboy);
  });
}

function validateSubmission(fields, file) {
  const name = (fields.name || "").trim();
  const func = (fields.function || "").trim();
  const phone = normalizePhone(fields.phone);
  const email = (fields.email || "").trim();

  if (!name || name.length < 2 || name.length > 60) {
    return { error: "Please provide a valid name (2–60 characters)." };
  }
  if (!func || func.length < 2 || func.length > 60) {
    return { error: "Please provide a valid target function." };
  }
  if (!phone) {
    return { error: "Please provide a valid 10-digit mobile number." };
  }
  if (!email || email.length > 100 || !EMAIL_RE.test(email) || email.includes("..")) {
    return { error: "Please provide a valid email address." };
  }
  if (!file || !file.buffer || file.buffer.length === 0) {
    return { error: "Please attach a non-empty CV file." };
  }
  if (!ALLOWED_EXT_RE.test(file.filename)) {
    return { error: "Only PDF, DOC, or DOCX files are allowed." };
  }

  return {
    data: {
      name,
      func,
      phone,
      email,
      subject: `New People-Mint CV: ${name} (${func})`,
    },
  };
}

function getMailConfig() {
  const user = (process.env.SMTP_USER || "").trim();
  const pass = (process.env.SMTP_PASS || "").trim();
  const to = (process.env.RECEIVER_EMAIL || "").trim();
  const host = (process.env.SMTP_HOST || "smtp.gmail.com").trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === "true"
    : port === 465;

  if (!user || !pass || !to) {
    return null;
  }

  return { user, pass, to, host, port, secure };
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

  const mailCfg = getMailConfig();
  if (!mailCfg) {
    console.error("CV dispatcher misconfigured: missing SMTP_USER, SMTP_PASS, or RECEIVER_EMAIL.");
    return res.status(500).json({
      ok: false,
      error: "Email service is not configured on the server.",
    });
  }

  let parsed;
  try {
    parsed = await parseMultipart(req);
  } catch (err) {
    return res.status(err.statusCode || 400).json({
      ok: false,
      error: err.message || "Invalid submission.",
    });
  }

  const { data, error } = validateSubmission(parsed.fields, parsed.file);
  if (error) {
    return res.status(400).json({ ok: false, error });
  }

  const transporter = nodemailer.createTransport({
    host: mailCfg.host,
    port: mailCfg.port,
    secure: mailCfg.secure,
    auth: {
      user: mailCfg.user,
      pass: mailCfg.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  const textBody = [
    "New People-Mint CV Submission",
    "------------------------------",
    `Name: ${data.name}`,
    `Function: ${data.func}`,
    `Phone: ${data.phone}`,
    `Email: ${data.email}`,
    `CV File: ${parsed.file.filename} (${Math.round(parsed.file.buffer.length / 1024)} KB)`,
  ].join("\n");

  const htmlBody = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1B2438;line-height:1.5;">
      <h2 style="margin:0 0 12px;color:#0A1A33;">New People-Mint CV Submission</h2>
      <table style="border-collapse:collapse;font-size:15px;">
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Name:</td><td>${escapeHtml(data.name)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Function:</td><td>${escapeHtml(data.func)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Phone:</td><td>${escapeHtml(data.phone)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">Email:</td><td><a href="mailto:${escapeHtml(data.email)}">${escapeHtml(data.email)}</a></td></tr>
        <tr><td style="padding:4px 12px 4px 0;font-weight:700;">CV File:</td><td>${escapeHtml(parsed.file.filename)} (${Math.round(parsed.file.buffer.length / 1024)} KB)</td></tr>
      </table>
      <p style="margin-top:16px;font-size:13px;color:#5A6B7B;">Reply directly to this email to reach the candidate.</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: `"People-Mint Careers" <${mailCfg.user}>`,
      to: mailCfg.to,
      replyTo: data.email,
      subject: data.subject,
      text: textBody,
      html: htmlBody,
      attachments: [
        {
          filename: parsed.file.filename,
          content: parsed.file.buffer,
          contentType: parsed.file.mimeType,
        },
      ],
    });

    return res.status(200).json({ ok: true, message: "CV submitted successfully." });
  } catch (err) {
    console.error("Failed to send CV email:", err && err.code ? `${err.code}: ${err.message}` : err);
    return res.status(502).json({
      ok: false,
      error: "Failed to dispatch email. Please try again later.",
    });
  }
}

module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: false,
  },
};