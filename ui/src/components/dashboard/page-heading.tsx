/** A shared heading anchors each project page and keeps its actions beside the title. */
import type { ReactNode } from 'react';

/** Render an optional loaded count, a short purpose, and the available actions. */
export default function PageHeading(props: {
  /** Navigation label. */ title: string;
  /** What a person can do here. */ description?: string;
  /** Number of loaded items, when known. */ count?: number;
  /** Actions for the whole page. */ children?: ReactNode;
}) {
  return (
    <header className="project-heading">
      <div>
        <h1>
          {props.title}
          {props.count !== undefined && ' '}
          {props.count !== undefined && <span>{props.count}</span>}
        </h1>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.children && <div className="project-actions">{props.children}</div>}
    </header>
  );
}
