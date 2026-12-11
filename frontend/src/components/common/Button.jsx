// src/components/common/Button.jsx
function Button({ children, className = '', style = {}, ...props }) {
  return (
    <button
      className={`px-4 py-2 rounded-md font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors ${className}`}
      style={{ background: 'var(--color-primary)', color: '#ffffff', ...style }}
      {...props}
    >
      {children}
    </button>
  );
}

export default Button;
