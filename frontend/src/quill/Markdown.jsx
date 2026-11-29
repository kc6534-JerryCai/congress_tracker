import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import { isSafeExternal, isSafePath } from "./client.js";

// Raw HTML in the model's output is never rendered (react-markdown escapes it). Links are
// allowed only to known site routes or official sources; anything else shows as plain text.
const components = {
  a({ href, children }) {
    if (isSafePath(href)) return <Link to={href}>{children}</Link>;
    if (isSafeExternal(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    return <span>{children}</span>;
  },
  img: () => null,
  table: ({ children }) => (
    <div className="quill-table"><table>{children}</table></div>
  ),
};

export default function Markdown({ text }) {
  return (
    <div className="quill-md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
