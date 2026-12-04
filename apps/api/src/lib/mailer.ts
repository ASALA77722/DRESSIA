/**
 * Envoi d'e-mails. Sans configuration SMTP, les messages sont seulement journalisés
 * en développement (jamais renvoyés par l'API) : aucun e-mail n'est simulé en production.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
  /** Messages réellement remis (tests / développement uniquement). */
  readonly outbox: MailMessage[];
  readonly delivers: boolean;
}

export class ConsoleMailer implements Mailer {
  readonly outbox: MailMessage[] = [];
  readonly delivers = false;

  async send(msg: MailMessage): Promise<void> {
    this.outbox.push(msg);
    console.info(`[mail:console] destinataire=${msg.to} sujet=${JSON.stringify(msg.subject)}`);
  }
}

export class SmtpMailer implements Mailer {
  readonly outbox: MailMessage[] = [];
  readonly delivers = true;
  private transport: { sendMail(options: Record<string, unknown>): Promise<unknown> } | null = null;

  constructor(
    private readonly smtpUrl: string,
    private readonly from: string
  ) {}

  private async getTransport() {
    if (!this.transport) {
      const nodemailer = (await import('nodemailer')) as unknown as {
        createTransport(url: string): { sendMail(options: Record<string, unknown>): Promise<unknown> };
      };
      this.transport = nodemailer.createTransport(this.smtpUrl);
    }
    return this.transport;
  }

  async send(msg: MailMessage): Promise<void> {
    const transport = await this.getTransport();
    await transport.sendMail({ from: this.from, to: msg.to, subject: msg.subject, text: msg.text });
    this.outbox.push(msg);
  }
}
