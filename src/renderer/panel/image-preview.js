window.createArtemioImagePreview = function createImagePreview({ $, act, imageName, isCompact }) {
  let imagePreview;

  function renderPreviewLens() {
    const picture = $('preview-image');
    const lens = $('preview-lens');
    const pointer = imagePreview?.pointer;
    if (!pointer || !picture.complete || !picture.naturalWidth) {
      lens.hidden = true;
      return;
    }
    const { clientX, clientY } = pointer;
    const frame = $('preview-frame').getBoundingClientRect();
    const bounds = picture.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height ||
        clientX < frame.left || clientX >= frame.right || clientY < frame.top || clientY >= frame.bottom) {
      lens.hidden = true;
      return;
    }
    lens.hidden = false;
    const size = lens.offsetWidth;
    const pixels = Math.round(size * window.devicePixelRatio);
    if (lens.width !== pixels || lens.height !== pixels) {
      lens.width = pixels;
      lens.height = pixels;
    }
    const scaleX = picture.naturalWidth / bounds.width;
    const scaleY = picture.naturalHeight / bounds.height;
    const sampleSize = size / 3;
    const context = lens.getContext('2d');
    context.clearRect(0, 0, pixels, pixels);
    context.drawImage(picture, (x - sampleSize / 2) * scaleX, (y - sampleSize / 2) * scaleY,
      sampleSize * scaleX, sampleSize * scaleY, 0, 0, pixels, pixels);
    lens.style.left = `${clientX - frame.left}px`;
    lens.style.top = `${clientY - frame.top}px`;
  }
  function trackPreviewPointer(event) {
    if (!imagePreview || event.pointerType === 'touch') return;
    imagePreview.pointer = { clientX: event.clientX, clientY: event.clientY };
    renderPreviewLens();
  }
  function clearPreviewPointer() {
    if (imagePreview) imagePreview.pointer = null;
    $('preview-lens').hidden = true;
  }
  async function showImagePreview(image, index) {
    if(!image?.preview) return;
    const dialog=$('image-preview'), picture=$('preview-image');
    const preview = { wasCompact: isCompact() };
    imagePreview=preview;
    $('preview-title').textContent=imageName(image,index);
    picture.src=image.preview;
    $('zoom-image').hidden=true;
    dialog.showModal();
    if(preview.wasCompact) void act('compact',false);
    if(image.id) {
      const result=await act('image-preview',image.id);
      if(imagePreview===preview && result.ok && result.value) {
        picture.src=result.value;
        renderPreviewLens();
        $('zoom-image').hidden=false;
      }
    }
  }
  function closeImagePreview(restoreCompact = true) {
    if(!imagePreview) return;
    const { wasCompact }=imagePreview;
    imagePreview=null;
    clearPreviewPointer();
    $('image-preview').close();
    $('preview-image').removeAttribute('src');
    $('preview-content').classList.remove('zoomed');
    $('zoom-image').setAttribute('aria-pressed','false');
    if(restoreCompact && wasCompact) void act('compact',true);
  }
  $('image-preview').onclick=event=>{if(event.target===$('image-preview')) closeImagePreview();};
  $('image-preview').addEventListener('cancel',event=>{event.preventDefault();closeImagePreview();});
  $('preview-image').addEventListener('pointerenter', trackPreviewPointer);
  $('preview-image').addEventListener('pointermove', trackPreviewPointer);
  $('preview-image').addEventListener('pointerleave', clearPreviewPointer);
  $('preview-image').addEventListener('pointercancel', clearPreviewPointer);
  $('preview-image').addEventListener('load', renderPreviewLens);
  $('preview-content').addEventListener('scroll', renderPreviewLens);
  window.addEventListener('resize', renderPreviewLens);
  window.addEventListener('blur', clearPreviewPointer);
  $('close-image').onclick=()=>closeImagePreview();
  $('zoom-image').onclick=()=>{
    const content=$('preview-content');
    $('zoom-image').setAttribute('aria-pressed',String(content.classList.toggle('zoomed')));
    content.scrollTop=content.scrollLeft=0;
    renderPreviewLens();
  };

  return {
    show: showImagePreview,
    close: closeImagePreview,
    get active() { return !!imagePreview; },
  };
};
