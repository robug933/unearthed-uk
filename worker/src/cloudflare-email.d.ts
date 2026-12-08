/** The part of the Workers runtime module we use (avoids pulling in @cloudflare/workers-types). */
declare module 'cloudflare:email' {
  export class EmailMessage {
    constructor(from: string, to: string, raw: string);
  }
}
