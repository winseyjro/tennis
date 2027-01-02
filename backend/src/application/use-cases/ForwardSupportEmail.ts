import type { RawEmailSender } from "../ports/RawEmailSender";
import type { RawEmailStore } from "../ports/RawEmailStore";
import {
  hasForwardingMarker,
  rewriteForForwarding,
} from "../services/rewriteForForwarding";

/** The application layer can't import the entrypoint's LogSink, so the use case owns this small shape. */
export interface ForwardLogger {
  info(message: string, attributes: Record<string, unknown>): void;
}

export interface ForwardSupportEmailConfig {
  readonly forwardTo: string;
  readonly forwardingAddress: string;
}

export interface SupportEmailEvent {
  readonly messageId: string;
  readonly spamVerdict: string;
  readonly virusVerdict: string;
}

type Outcome = "forwarded" | "dropped-virus" | "dropped-loop";

export class ForwardSupportEmail {
  constructor(
    private readonly store: RawEmailStore,
    private readonly sender: RawEmailSender,
    private readonly logger: ForwardLogger,
    private readonly config: ForwardSupportEmailConfig,
  ) {}

  async execute(event: SupportEmailEvent): Promise<void> {
    if (event.virusVerdict === "FAIL") {
      this.log(event, "dropped-virus");
      return;
    }
    const raw = await this.store.get(event.messageId);
    if (hasForwardingMarker(raw)) {
      this.log(event, "dropped-loop");
      return;
    }
    const forwarded = rewriteForForwarding(raw, {
      suspectedSpam: event.spamVerdict === "FAIL",
      forwardingAddress: this.config.forwardingAddress,
    });
    await this.sender.send({
      from: this.config.forwardingAddress,
      to: this.config.forwardTo,
      raw: forwarded,
    });
    this.log(event, "forwarded");
  }

  // Only the ID, the verdicts and the outcome: no address or subject may reach the logs (R4.6).
  private log(event: SupportEmailEvent, outcome: Outcome): void {
    this.logger.info("support email handled", {
      messageId: event.messageId,
      spamVerdict: event.spamVerdict,
      virusVerdict: event.virusVerdict,
      outcome,
    });
  }
}
