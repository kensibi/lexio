interface PageHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function PageHeader({ title, description, action }: PageHeaderProps) {
  return (
    <div className="flex items-start justify-between mb-6">
      <div>
        <h1 className="text-[20px] font-light tracking-tight leading-tight" style={{ color: "#f0f0f0" }}>{title}</h1>
        {description && (
          <p className="text-[12px] mt-0.5" style={{ color: "#606060" }}>{description}</p>
        )}
      </div>
      {action && <div className="flex-shrink-0 ml-4">{action}</div>}
    </div>
  );
}
