import { createContext, useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import io from 'socket.io-client';
import { toast } from 'react-toastify';
import { getUnreadCount } from '../services/notificationService';
import { getUnreadMessagesCount } from '../services/conversationService';
import { getCurrentUser } from '../services/authService';
import { BACKEND_URL } from '../utils/constants';

export const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const storedUser = localStorage.getItem('user');
      return storedUser && storedUser !== 'undefined' ? JSON.parse(storedUser) : null;
    } catch {
      localStorage.removeItem('user');
      return null;
    }
  });

  const [token, setToken] = useState(() => localStorage.getItem('token') || null);
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [socket, setSocket] = useState(null);
  const socketRef = useRef(null);

  useEffect(() => {
    let isMounted = true;
    const verifySession = async () => {
      if (!token) {
        if (isMounted) setLoading(false);
        return;
      }
      try {
        const res = await getCurrentUser();
        if (isMounted && res.data?.user) {
          setUser(res.data.user);
        }
      } catch (err) {
        if (err.response?.status === 401 && isMounted) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    verifySession();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (user && token) {
      getUnreadCount()
        .then((res) => {
          if (res.data && typeof res.data.count !== 'undefined') {
            setUnreadCount(res.data.count);
          }
        })
        .catch(console.error);

      getUnreadMessagesCount()
        .then((res) => {
          if (res.data && typeof res.data.unreadMessagesCount !== 'undefined') {
            setUnreadMessagesCount(res.data.unreadMessagesCount);
          }
        })
        .catch(console.error);
    }
  }, [user, token]);

  useEffect(() => {
    if (import.meta.env.DEV) console.log('Token updated:', token);
    try {
      if (token) {
        localStorage.setItem('token', token);
      } else {
        localStorage.removeItem('token');
      }
    } catch (error) {
      console.error('Failed to sync token with localStorage:', error);
      toast.error('Failed to sync token with storage.');
    }
  }, [token]);

  useEffect(() => {
    if (import.meta.env.DEV) console.log('User state changed:', user);
    try {
      if (user) {
        localStorage.setItem('user', JSON.stringify(user));
      } else {
        localStorage.removeItem('user');
      }
    } catch (error) {
      console.error('Failed to sync user with localStorage:', error);
      toast.error('Failed to sync user with storage.');
    }

    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
      setSocket(null);
    }

    if (user && user.id) {
      const isProduction = !import.meta.env.DEV;
      const backendUrl = isProduction ? BACKEND_URL.replace(/^http:/, 'https:') : BACKEND_URL;
      console.log('Initializing Socket.IO connection to:', backendUrl);

      const newSocket = io(backendUrl, {
        path: '/socket.io',
        query: { userId: user.id },
        transports: ['websocket', 'polling'],
        upgrade: true,
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 30000,
        forceNew: true,
      });
      socketRef.current = newSocket;
      setSocket(newSocket);

      socketRef.current.on('connect', () => {
        console.log('Socket connected:', socketRef.current.id);
        socketRef.current.emit('joinUserRoom', user.id);
      });

      socketRef.current.on('connect_error', (error) => {
        console.error('Connection error:', error.message, 'Code:', error.code || 'N/A');
        toast.error(`WebSocket connection error: ${error.message || 'Unable to connect to server'}. Retrying...`, {
          autoClose: 5000,
        });
      });

      socketRef.current.on('disconnect', (reason) => {
        console.log('Disconnected due to:', reason);
        if (reason === 'io server disconnect') {
          toast.warn('Server disconnected. Attempting to reconnect...', {
            autoClose: 5000,
          });
        }
      });

      socketRef.current.on('newNotification', (notification) => {
        const notifId = Date.now();
        const notifType = notification.type || 'info';
        const message = notification.message || 'New notification received';
        setNotifications((prev) => [...prev, { id: notifId, message, type: notifType }]);
        setUnreadCount((prev) => prev + 1);
        toast[notifType === 'error' ? 'error' : 'info'](message, {
          autoClose: 5000,
          onClose: () => removeNotification(notifId),
        });
      });

      socketRef.current.on('receiveMessage', (message) => {
        console.log('Received message:', message);
        // Only increment if we are not currently viewing that conversation.
        // Actually, for simplicity at Context level, increment overall unread message count.
        // The Messages view will reset or decrement it when viewing.
        setUnreadMessagesCount((prev) => prev + 1);
      });

      socketRef.current.on('errorMessage', (errorMsg) => {
        console.error('Socket error message:', errorMsg);
        const notifId = Date.now();
        setNotifications((prev) => [...prev, { id: notifId, message: errorMsg || 'An error occurred', type: 'error' }]);
        toast.error(errorMsg || 'An error occurred', {
          autoClose: 5000,
          onClose: () => removeNotification(notifId),
        });
      });

      const pingInterval = setInterval(() => {
        if (socketRef.current && socketRef.current.connected) {
          console.log('Sending ping');
          socketRef.current.emit('ping');
        }
      }, 30000);

      socketRef.current.on('pong', () => {
        console.log('Received pong');
      });

      return () => {
        if (socketRef.current) {
          socketRef.current.disconnect();
          socketRef.current = null;
          setSocket(null);
          clearInterval(pingInterval);
        }
        setNotifications([]);
      };
    }
  }, [user?.id]);

  const login = (newToken, userData) => {
    if (import.meta.env.DEV) console.log('Logging in with token:', newToken, 'and userData:', userData);
    setToken(newToken);
    setUser(userData);
    toast.success('Logged in successfully!');
    try {
      localStorage.setItem('token', newToken);
      localStorage.setItem('user', JSON.stringify(userData));
    } catch (error) {
      console.error('Failed to save login data to localStorage:', error);
      toast.error('Failed to save login data.');
    }
  };

  const logout = () => {
    if (import.meta.env.DEV) console.log('Logging out');
    setToken(null);
    setUser(null);
    toast.info('Logged out successfully!');
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
    } catch (error) {
      console.error('Failed to clear localStorage on logout:', error);
      toast.error('Failed to clear login data.');
    }
  };

  const addNotification = (message, type = 'info') => {
    if (import.meta.env.DEV) console.log('Adding notification:', { message, type });
    const notifId = Date.now();
    setNotifications((prev) => [...prev, { id: notifId, message, type }]);
    toast[type === 'error' ? 'error' : type === 'success' ? 'success' : 'info'](message, {
      autoClose: 5000,
      onClose: () => removeNotification(notifId),
    });
  };

  const removeNotification = (id) => {
    if (import.meta.env.DEV) console.log('Removing notification with id:', id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const isAdmin = user?.role === 'admin';

  const value = {
    user,
    setUser, // Add setUser to context value
    token,
    login,
    logout,
    loading,
    isAdmin,
    socket,
    notifications,
    unreadCount,
    setUnreadCount,
    unreadMessagesCount,
    setUnreadMessagesCount,
    addNotification,
    removeNotification,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

AuthProvider.propTypes = {
  children: PropTypes.node.isRequired,
};

export default AuthContext;