declare module 'yt-search' {
  export interface YtsVideoItem {
    videoId?: string;
    title?: string;
    seconds?: number;
    duration?: { seconds?: number; timestamp?: string };
    thumbnail?: string;
    image?: string;
    author?: { name?: string };
  }

  export interface YtsSearchResult {
    videos?: YtsVideoItem[];
  }

  export default function yts(query: string): Promise<YtsSearchResult>;
}
