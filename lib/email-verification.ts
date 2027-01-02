export const EMAIL_SEND_FAILED_MESSAGE =
  "We couldn't send the code. Please try again in a minute or contact us."

export function verificationEmailFailed(result: { emailSent?: boolean } | null | undefined) {
  return result?.emailSent === false
}
