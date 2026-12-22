export default function DataStatus({ resource }) {
  if (resource.error) {
    return (
      <div className="listing-empty">
        <p role="alert">{resource.error.message}</p>
        <button type="button" className="button" onClick={resource.retry}>Повторить</button>
      </div>
    );
  }
  return <p role="status">Загрузка…</p>;
}
