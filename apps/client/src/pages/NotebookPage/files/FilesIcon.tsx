const iconsUrl = `${import.meta.env.VITE_STATIC_URL}/img/notebook-files`;

const icons = {
    alert: { file: 'alert.svg', size: 24 },
    chevronClosed: { file: 'chevron-closed.svg', size: 16 },
    chevronOpen: { file: 'chevron-open.svg', size: 16 },
    close: { file: 'close.svg', size: 16 },
    file: { file: 'file.svg', size: 16 },
    folder: { file: 'folder.svg', size: 16 },
    trash: { file: 'trash.svg', size: 16 },
    upload: { file: 'upload.svg', size: 24 },
};

/** Декоративная иконка из макета панели файлов в исходном размере. */
export function FilesIcon({ name }: { name: keyof typeof icons }) {
    const { file, size } = icons[name];
    return <img src={`${iconsUrl}/${file}`} width={size} height={size} alt="" aria-hidden="true" />;
}
