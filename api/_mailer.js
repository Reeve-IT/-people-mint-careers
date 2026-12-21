const nodemailer = require("nodemailer");

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setCors(req, res) {
  const origin = req.headers.origin;
  const allowedOrigin = process.env.ALLOWED_ORIGIN || origin || "*";
  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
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

async function sendEmail({ subject, replyTo, text, html, attachments }) {
  const mailCfg = getMailConfig();
  if (!mailCfg) {
    const err = new Error("Email service is not configured on the server.");
    err.code = "MAIL_CONFIG_MISSING";
    throw err;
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

  await transporter.sendMail({
    from: `"People-Mint Careers" <${mailCfg.user}>`,
    to: mailCfg.to,
    replyTo,
    subject,
    text,
    html,
    attachments: attachments || [],
  });
}

module.exports = {
  escapeHtml,
  setCors,
  getMailConfig,
  sendEmail,
};