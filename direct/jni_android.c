#include <jni.h>
#include <stdlib.h>
#include <string.h>
extern char *TideRequest(char*,char*,char*);
extern char *TideOfflineLayout(char*);

static char *copied(JNIEnv *env,jbyteArray array){
    jsize size=(*env)->GetArrayLength(env,array);
    char *result=calloc(size+1,1);
    if(result) (*env)->GetByteArrayRegion(env,array,0,size,(jbyte*)result);
    return result;
}
static jbyteArray response(JNIEnv *env,char *out){
    if(!out)return NULL;
    jsize len=strlen(out);
    jbyteArray bytes=(*env)->NewByteArray(env,len);
    if(bytes)(*env)->SetByteArrayRegion(env,bytes,0,len,(jbyte*)out);
    free(out);
    return bytes;
}
JNIEXPORT jbyteArray JNICALL Java_org_tbend_tidemail_Direct_runNative(JNIEnv *env,jobject self,jbyteArray req,jbyteArray vault,jbyteArray password){
    char *a=copied(env,req),*b=copied(env,vault),*c=copied(env,password);
    char *out=a && b && c ? TideRequest(a,b,c):NULL;
    free(a);free(b);free(c);
    return response(env,out);
}
JNIEXPORT jbyteArray JNICALL Java_org_tbend_tidemail_Direct_offlineLayout(JNIEnv *env,jobject self,jbyteArray html){
    char *raw=copied(env,html);
    char *out=raw ? TideOfflineLayout(raw):NULL;
    free(raw);
    return response(env,out);
}
