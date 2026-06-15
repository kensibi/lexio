interface PageHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function PageHeader({ title, description, action }: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8 pb-4 border-b border-border/10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground leading-none">{title}</h1>
        {description && (
          <p className="text-[14px] mt-2 text-muted-foreground font-medium">{description}</p>
        )}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}
