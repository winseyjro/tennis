/**
 * Configuration for CDK deployment
 * 
 * Set your verified SES email address here before deploying.
 */

export const config = {
  /**
   * The email address to send notifications FROM.
   * This MUST be verified in SES before deployment.
   * 
   * Since winseyjro.uk domain is verified in SES, you can use any email address
   * at this domain (e.g., alerts@winseyjro.uk, noreply@winseyjro.uk, etc.)
   */
  sesFromEmail: "tennis@winseyjro.uk",
};
