import alert from './icons/alert.svg?url&no-inline';
import chevronClosed from './icons/chevron-closed.svg?url&no-inline';
import chevronOpen from './icons/chevron-open.svg?url&no-inline';
import close from './icons/close.svg?url&no-inline';
import file from './icons/file.svg?url&no-inline';
import folder from './icons/folder.svg?url&no-inline';
import trash from './icons/trash.svg?url&no-inline';
import upload from './icons/upload.svg?url&no-inline';

const icons = {
    alert: { src: alert, size: 24 },
    chevronClosed: { src: chevronClosed, size: 16 },
    chevronOpen: { src: chevronOpen, size: 16 },
    close: { src: close, size: 16 },
    file: { src: file, size: 16 },
    folder: { src: folder, size: 16 },
    trash: { src: trash, size: 16 },
    upload: { src: upload, size: 24 },
};

/** Декоративная иконка из макета панели файлов в исходном размере. */
export function FilesIcon({ name }: { name: keyof typeof icons }) {
    const { src, size } = icons[name];
    return <img src={src} width={size} height={size} alt="" aria-hidden="true" />;
}
