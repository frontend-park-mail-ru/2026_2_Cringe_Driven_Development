// Нативные теги, которых пока нет в JSX-типах @cdd-team/react.
import type { BaseHTMLAttributes } from '@cdd-team/react';

declare module '@cdd-team/react/jsx-runtime' {
    namespace JSX {
        interface IntrinsicElements {
            mark: BaseHTMLAttributes<HTMLElement>;
            search: BaseHTMLAttributes<HTMLElement>;
            output: BaseHTMLAttributes<HTMLOutputElement>;
            progress: BaseHTMLAttributes<HTMLProgressElement> & { max?: number; value?: number };
            iframe: BaseHTMLAttributes<HTMLIFrameElement> & { src?: string; title?: string };
        }
    }
}
