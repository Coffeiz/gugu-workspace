export interface RedisAgentCancellationCommands {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds: number): Promise<boolean>
  publish(channel: string, value: string): Promise<number>
}

export interface LiveSubscriptionMessage {
  channel: string
  data: string
}

export interface LiveSubscription {
  next(signal: AbortSignal): Promise<LiveSubscriptionMessage | null>
  close(): Promise<void>
}

export type LiveSubscriptionFactory = (channels: readonly string[]) => Promise<LiveSubscription>
