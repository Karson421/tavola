import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export const MAX_IMAGE_DROP_BYTES = 15 * 1024 * 1024;

export type DroppedImageFile = {
  uri: string;
  fileName: string;
  mimeType: string;
  size: number;
  file: File;
};

export type ImageDropErrorCode = 'type' | 'size' | 'empty';

type ImageDropZoneProps = {
  children: React.ReactNode;
  onDropImages: (images: DroppedImageFile[]) => void;
  onDropError?: (code: ImageDropErrorCode, file?: File) => void;
  style?: StyleProp<ViewStyle>;
  activeStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  maxBytes?: number;
  multiple?: boolean;
  /** Optional overlay shown while a file is dragged over the zone. */
  overlay?: React.ReactNode;
};

function isImageFile(file: File): boolean {
  if (file.type) return file.type.startsWith('image/');
  return /\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i.test(file.name || '');
}

function isFileDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] === 'Files') return true;
  }
  return false;
}

/**
 * Cross-platform wrapper around a web drag-and-drop target for images.
 * On web it attaches DOM listeners directly to the rendered View so dropped
 * image files produce the same blob URLs as expo-image-picker. On native it
 * simply renders its children.
 */
export function ImageDropZone({
  children,
  onDropImages,
  onDropError,
  style,
  activeStyle,
  disabled = false,
  maxBytes = MAX_IMAGE_DROP_BYTES,
  multiple = true,
  overlay,
}: ImageDropZoneProps) {
  const hostRef = useRef<any>(null);
  const [dragActive, setDragActive] = useState(false);
  const depthRef = useRef(0);
  const onDropImagesRef = useRef(onDropImages);
  const onDropErrorRef = useRef(onDropError);
  const disabledRef = useRef(disabled);
  const maxBytesRef = useRef(maxBytes);
  const multipleRef = useRef(multiple);
  onDropImagesRef.current = onDropImages;
  onDropErrorRef.current = onDropError;
  disabledRef.current = disabled;
  maxBytesRef.current = maxBytes;
  multipleRef.current = multiple;

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node: HTMLElement | null = hostRef.current;
    if (!node || typeof node.addEventListener !== 'function') return;

    const reset = () => {
      depthRef.current = 0;
      setDragActive(false);
    };

    const handleDragEnter = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (disabledRef.current) return;
      depthRef.current += 1;
      setDragActive(true);
    };

    const handleDragOver = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = disabledRef.current ? 'none' : 'copy';
      }
      if (!disabledRef.current) setDragActive(true);
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      depthRef.current = Math.max(0, depthRef.current - 1);
      if (depthRef.current === 0) setDragActive(false);
    };

    const handleDrop = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      reset();
      if (disabledRef.current) return;

      const dropped = event.dataTransfer?.files
        ? Array.from(event.dataTransfer.files)
        : [];
      if (dropped.length === 0) {
        onDropErrorRef.current?.('empty');
        return;
      }
      const files = multipleRef.current ? dropped : dropped.slice(0, 1);
      const valid: DroppedImageFile[] = [];
      for (const file of files) {
        if (!isImageFile(file)) {
          onDropErrorRef.current?.('type', file);
          continue;
        }
        if (file.size > maxBytesRef.current) {
          onDropErrorRef.current?.('size', file);
          continue;
        }
        valid.push({
          uri: URL.createObjectURL(file),
          fileName: file.name,
          mimeType: file.type,
          size: file.size,
          file,
        });
      }
      if (valid.length > 0) {
        onDropImagesRef.current(valid);
      }
    };

    node.addEventListener('dragenter', handleDragEnter);
    node.addEventListener('dragover', handleDragOver);
    node.addEventListener('dragleave', handleDragLeave);
    node.addEventListener('drop', handleDrop);
    return () => {
      node.removeEventListener('dragenter', handleDragEnter);
      node.removeEventListener('dragover', handleDragOver);
      node.removeEventListener('dragleave', handleDragLeave);
      node.removeEventListener('drop', handleDrop);
    };
  }, []);

  return (
    <View ref={hostRef} style={[style, dragActive && !disabled ? activeStyle : null]}>
      {children}
      {dragActive && !disabled && overlay ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {overlay}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Read a File as raw base64 (without the data URL prefix), matching the
 * `base64` field returned by expo-image-picker on web.
 */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read file'));
        return;
      }
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}
