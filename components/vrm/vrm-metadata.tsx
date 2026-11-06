import { VRM } from "@pixiv/three-vrm"

interface VRMMetadataProps {
  vrm: VRM | null
}

export function VRMMetadata({ vrm }: VRMMetadataProps) {
  if (!vrm || !vrm.meta) {
    return null
  }

  const meta = vrm.meta

  return (
    <div className="p-4 border rounded-lg bg-card">
      <h3 className="text-lg font-semibold mb-3">VRM Metadata</h3>
      
      <div className="space-y-2 text-sm">
        {meta.name && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Name:</span>
            <span className="font-medium">{meta.name}</span>
          </div>
        )}
        
        {meta.version && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Version:</span>
            <span className="font-medium">{meta.version}</span>
          </div>
        )}
        
        {meta.authors && meta.authors.length > 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Authors:</span>
            <span className="font-medium">{meta.authors.join(", ")}</span>
          </div>
        )}
        
        {meta.copyrightInformation && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Copyright:</span>
            <span className="font-medium text-xs">{meta.copyrightInformation}</span>
          </div>
        )}
        
        {meta.contactInformation && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">Contact:</span>
            <span className="font-medium text-xs">{meta.contactInformation}</span>
          </div>
        )}
        
        {meta.licenseUrl && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">License:</span>
            <a 
              href={meta.licenseUrl} 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-blue-500 hover:text-blue-600 text-xs underline"
            >
              View License
            </a>
          </div>
        )}
      </div>
    </div>
  )
}

// %%%%%LAST%%%%%