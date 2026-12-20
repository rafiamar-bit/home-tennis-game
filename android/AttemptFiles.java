// AttemptFiles.java
package com.rafiamar.hometennis;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.List;

public final class AttemptFiles extends ContentProvider {
    public boolean onCreate(){return true;}
    static boolean allowed(String name){
        return name!=null && name.matches("swing-[0-9]{3,7}\\.(webm|mp4)|tennis-report\\.json");
    }
    private File resolve(Uri uri){
        List<String> path=uri.getPathSegments();
        if(path.size()!=2||!path.get(0).matches("[a-f0-9]{32}")||!allowed(path.get(1)))
            throw new IllegalArgumentException("Unknown attachment");
        File dir=new File(getContext().getCacheDir(),"mail/"+path.get(0));
        return new File(dir,path.get(1));
    }
    @Override public String getType(Uri uri){
        String name=resolve(uri).getName();
        return name.endsWith(".webm")?"video/webm":name.endsWith(".mp4")?"video/mp4":"application/json";
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String order){
        File file=resolve(uri);
        String[] names=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor result=new MatrixCursor(names);
        if(file.isFile()){
            MatrixCursor.RowBuilder row=result.newRow();
            for(String col:names){
                if(OpenableColumns.DISPLAY_NAME.equals(col))row.add(file.getName());
                else if(OpenableColumns.SIZE.equals(col))row.add(file.length());
                else row.add(null);
            }
        }
        return result;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        if(!"r".equals(mode))throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(resolve(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
    public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}
