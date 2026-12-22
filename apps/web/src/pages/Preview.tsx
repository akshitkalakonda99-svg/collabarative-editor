import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";

/**
 * Markdown preview. The text is written by other people, so the HTML that
 * marked produces is sanitised with DOMPurify before it touches the page:
 * otherwise anyone with edit access could inject a <script> (stored XSS).
 */
export function Preview({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className="preview" data-testid="preview" dangerouslySetInnerHTML={{ __html: html }} />;
}
