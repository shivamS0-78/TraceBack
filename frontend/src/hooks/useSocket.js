import { useEffect, useState } from 'react';
import io from 'socket.io-client';
import { BACKEND_URL } from '../utils/constants';

const socket = io(BACKEND_URL);

export const useSocket = () => {
  const [messages, setMessages] = useState([]);

  useEffect(() => {
    socket.on('message', (message) => {
      setMessages((prev) => [...prev, message]);
    });

    return () => {
      socket.off('message');
    };
  }, []);

  const sendMessage = (message) => {
    socket.emit('message', message);
  };

  return { messages, sendMessage };
};