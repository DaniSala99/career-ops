import { Resend } from 'resend';
import { config } from '../../config.mjs';

let client = null;

function getClient() {
  if (!config.mail.resendApiKey) {
    throw new Error('mail: RESEND_API_KEY is not set — see server/.env.example');
  }
  if (!client) {
    client = new Resend(config.mail.resendApiKey);
  }
  return client;
}

/**
 * @param {{to: string, subject: string, html: string}} params
 * @returns {Promise<{id: string}>}
 */
export async function sendEmail({ to, subject, html }) {
  const { data, error } = await getClient().emails.send({
    from: config.mail.fromEmail,
    to: [to],
    subject,
    html,
  });
  if (error) {
    // Resend returns { data, error } rather than throwing — normalize to a
    // thrown Error so callers (send-digest.mjs, the pipeline) use one
    // consistent try/catch pattern with every other external call in this
    // codebase (Anthropic, Gmail).
    throw new Error(`Resend send failed: ${error.name ?? 'error'} — ${error.message ?? JSON.stringify(error)}`);
  }
  return data;
}
