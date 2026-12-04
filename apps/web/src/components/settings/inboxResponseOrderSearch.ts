export const INBOX_RESPONSE_ORDER_TITLE = "Order by last response";

export const INBOX_RESPONSE_ORDER_SEARCH_ITEM = {
  id: "inbox-response-order",
  title: INBOX_RESPONSE_ORDER_TITLE,
  to: "/settings/general",
  searchTerms: ["sort inbox threads sidebar latest reply finished recent activity"],
} as const;
