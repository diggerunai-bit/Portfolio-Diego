import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function Md({ children }: { children: string }) {
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children: c }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
          table: ({ children: c }) => (
            <div className="table-wrap">
              <table>{c}</table>
            </div>
          ),
          // Las imágenes remotas no se cargan: podrían usarse para sacar datos de la conversación.
          img: ({ alt }) => <em>{alt}</em>,
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}
