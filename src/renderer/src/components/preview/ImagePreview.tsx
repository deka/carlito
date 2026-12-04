import { useEditorStore } from '../../store/useEditorStore';
import { ImageViewer } from './ImageViewer';
import { dataUrlByteSize, useImageData } from './useImageDataUrl';

interface Props {
  groupId: string;
}

const readImage = (path: string) => window.api.file.readDataUrl(path).then((result) => result.dataUrl);

/** Full-tab preview of raster images, which have no text source to edit. */
export function ImagePreview({ groupId }: Props) {
  const path = useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === groupId)?.activeTabId;
    return state.tabs.find((candidate) => candidate.id === activeTabId)?.path;
  });
  const { value: dataUrl, error } = useImageData(path, readImage);

  return (
    <ImageViewer
      key={path}
      src={dataUrl}
      alt={path ?? ''}
      byteSize={dataUrl ? dataUrlByteSize(dataUrl) : undefined}
      error={error}
      decodeErrorMessage="Cannot preview image: the file could not be decoded."
      upscale={false}
    />
  );
}
