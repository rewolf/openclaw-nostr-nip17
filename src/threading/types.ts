export interface InboundRumorMeta {
  tags: string[][];
  rumorId: string;
}

export interface ThreadRoutingOptions {
  enabled?: boolean;
  inheritFromParent?: boolean;
}
