import React, { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import { ToastContainer, type ToastData } from '../components/Toast';

interface ToastOptions {
  title: string;
  subtitle?: string;
  icon?: 'calendar' | 'check' | 'queue' | 'heart';
  emoji?: string;
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContextType {
  showToast: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const idCounter = useRef(0);

  const showToast = useCallback((options: ToastOptions) => {
    const id = `toast-${Date.now()}-${idCounter.current++}`;
    const newToast: ToastData = {
      id,
      ...options,
    };
    setToasts((prev) => [...prev, newToast]);
  }, []);

  const hideToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <ToastContainer toasts={toasts} onHide={hideToast} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
