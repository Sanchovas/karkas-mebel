import { Link } from 'react-router-dom';

export default function HomeLink({ section, ...props }) {
  return <Link to={{ pathname: '/', hash: section ? `#${section}` : '' }} {...props} />;
}
