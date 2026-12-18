import { Link } from 'react-router-dom'
import { ArrowLeft } from '@phosphor-icons/react'
import { PageHeader } from '../../ui/kit'
import { CustomEngineManager } from '../../engine/CustomEngineManager'

/** Engine imports and installed-engine management live on their own page. */
export default function CustomEnginesPage() {
  return (
    <div className="mx-auto max-w-2xl pb-8">
      <PageHeader title="Engine manager" />
      <div className="grid gap-4 px-4 lg:px-6">
        <Link to="/settings" className="btn btn-ghost w-fit">
          <ArrowLeft size={18} weight="bold" /> Back to settings
        </Link>
        <CustomEngineManager />
      </div>
    </div>
  )
}
